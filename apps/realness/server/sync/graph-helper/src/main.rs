use relate::{Connection, Database, Value};
use serde_json::{json, Map, Value as Json};
use std::collections::BTreeMap;
use std::io::{self, BufRead, Read, Write};


fn json_to_value(v: &Json) -> Value {
    match v {
        Json::Null => Value::Null,
        Json::Bool(b) => Value::Bool(*b),
        Json::Number(n) => {
            if let Some(i) = n.as_i64() {
                Value::Int(i)
            } else {
                Value::Float(n.as_f64().unwrap_or(0.0))
            }
        }
        Json::String(s) => Value::String(s.as_str().into()),
        Json::Array(a) => Value::List(a.iter().map(json_to_value).collect::<Vec<_>>().into()),
        Json::Object(o) => {
            let map = o
                .iter()
                .map(|(k, v)| (k.clone(), json_to_value(v)))
                .collect::<BTreeMap<_, _>>();
            Value::Map(std::sync::Arc::new(map.into()))
        }
    }
}

fn value_to_json(v: &Value) -> Json {
    match v {
        Value::Null => Json::Null,
        Value::Bool(b) => Json::Bool(*b),
        Value::Int(i) => json!(i),
        Value::Float(f) => json!(f),
        Value::String(s) => Json::String(s.to_string()),
        Value::List(l) => Json::Array(l.iter().map(value_to_json).collect()),
        Value::Map(m) => {
            let mut out = Map::new();
            for (k, val) in m.iter() {
                out.insert(k.clone(), value_to_json(val));
            }
            Json::Object(out)
        }
        other => Json::String(other.to_string()),
    }
}

fn params_of(json: Option<&Json>) -> BTreeMap<String, Value> {
    let mut params = BTreeMap::new();
    if let Some(Json::Object(map)) = json {
        for (k, v) in map {
            params.insert(k.clone(), json_to_value(v));
        }
    }
    params
}

fn build(path: &str, input: &Json) -> relate::Result<()> {
    let tmp = format!("{path}.tmp.rl");
    let _ = std::fs::remove_file(&tmp);
    let _ = std::fs::remove_dir_all(&tmp);
    let db = Database::open(&tmp)?;
    let mut conn = db.connect()?;
    conn.begin()?;
    let labels = ["Person", "Org", "Folder", "Plan", "Commons"];
    for label in labels {
        let rows: Vec<Value> = input["nodes"]
            .as_array()
            .map(|nodes| {
                nodes
                    .iter()
                    .filter(|n| n["label"].as_str() == Some(label))
                    .map(|n| {
                        let mut m = BTreeMap::new();
                        m.insert("id".to_string(), Value::String(n["id"].as_str().unwrap_or("").into()));
                        if label == "Plan" {
                            m.insert("path".to_string(), Value::String(n["path"].as_str().unwrap_or("").into()));
                            m.insert("summary".to_string(), Value::String(n["summary"].as_str().unwrap_or("").into()));
                        }
                        Value::Map(std::sync::Arc::new(m.into()))
                    })
                    .collect()
            })
            .unwrap_or_default();
        if rows.is_empty() {
            continue;
        }
        let cypher = if label == "Plan" {
            "UNWIND $rows AS r CREATE (:Plan {id: r.id, path: r.path, summary: r.summary})".to_string()
        } else {
            format!("UNWIND $rows AS r CREATE (:{label} {{id: r.id}})")
        };
        conn.query_with_params(&cypher, BTreeMap::from([("rows".to_string(), Value::List(rows.into()))]))?;
    }
    let edge_labels = [
        ("MEMBER_OF", "Person", "Org"),
        ("IN_FOLDER", "Person", "Folder"),
        ("OWNS", "Person", "Folder"),
        ("HOLDS_ORG", "Org", "Folder"),
        ("HOLDS_FOLDER", "Folder", "Folder"),
        ("HOLDS_PLAN", "Folder", "Plan"),
        ("NEEDS", "Plan", "Folder"),
        ("GRANTED_TO", "Plan", "Commons"),
    ];
    for (kind, from_label, to_label) in edge_labels {
        let rows: Vec<Value> = input["edges"]
            .as_array()
            .map(|edges| {
                edges
                    .iter()
                    .filter(|e| e["kind"].as_str() == Some(kind))
                    .map(|e| {
                        let mut m = BTreeMap::new();
                        m.insert("a".to_string(), Value::String(e["from"].as_str().unwrap_or("").into()));
                        m.insert("b".to_string(), Value::String(e["to"].as_str().unwrap_or("").into()));
                        Value::Map(std::sync::Arc::new(m.into()))
                    })
                    .collect()
            })
            .unwrap_or_default();
        if rows.is_empty() {
            continue;
        }
        let rel = match kind {
            "HOLDS_ORG" | "HOLDS_FOLDER" | "HOLDS_PLAN" => "HOLDS",
            other => other,
        };
        let cypher = format!(
            "UNWIND $rows AS r MATCH (a:{from_label} {{id: r.a}}), (b:{to_label} {{id: r.b}}) CREATE (a)-[:{rel}]->(b)"
        );
        conn.query_with_params(&cypher, BTreeMap::from([("rows".to_string(), Value::List(rows.into()))]))?;
    }
    conn.commit()?;
    drop(conn);
    drop(db);
    let _ = std::fs::remove_file(path);
    let _ = std::fs::remove_dir_all(path);
    std::fs::rename(&tmp, path)?;
    Ok(())
}

fn run_query(conn: &mut relate::Connection, input: &Json) -> relate::Result<Json> {
    let cypher = input["cypher"].as_str().unwrap_or("");
    let params = params_of(input.get("params"));
    let result = conn.query_with_params(cypher, params)?;
    let rows: Vec<Json> = result
        .rows
        .iter()
        .map(|row| Json::Array(row.iter().map(value_to_json).collect()))
        .collect();
    Ok(json!({"columns": result.header.columns, "rows": rows}))
}

fn query(path: &str, input: &Json) -> relate::Result<()> {
    let db = Database::open_read_only(path)?;
    let mut conn = db.connect()?;
    let out = run_query(&mut conn, input)?;
    println!("{}", out);
    Ok(())
}

fn serve(path: &str) -> relate::Result<()> {
    let db = Database::open_read_only(path)?;
    let mut conn = db.connect()?;
    let stdin = io::stdin();
    let mut stdout = io::stdout();
    for line in stdin.lock().lines() {
        let line = match line {
            Ok(line) => line,
            Err(_) => break,
        };
        let input: Json = serde_json::from_str(&line).unwrap_or(Json::Null);
        let out = match run_query(&mut conn, &input) {
            Ok(out) => out,
            Err(error) => json!({"error": error.to_string()}),
        };
        writeln!(stdout, "{}", out).unwrap();
        stdout.flush().unwrap();
    }
    Ok(())
}


fn change(path: &str, input: &Json) -> relate::Result<()> {
    let db = Database::open(path)?;
    let mut conn = db.connect()?;
    conn.begin()?;
    let ops = input["ops"].as_array().cloned().unwrap_or_default();
    for op in ops {
        let file = op["file"].as_str().unwrap_or("");
        if op["op"].as_str() == Some("delete") {
            conn.query_with_params(
                "MATCH (n:N {file: $file}) DETACH DELETE n",
                BTreeMap::from([("file".into(), Value::String(file.into()))]),
            )?;
            continue;
        }
        let nodes = op["nodes"].as_array().cloned().unwrap_or_default();
        let ids: Vec<Value> = nodes
            .iter()
            .map(|n| Value::String(n["id"].as_str().unwrap_or("").into()))
            .collect();
        conn.query_with_params(
            "MATCH (n:N {file: $file}) WHERE NOT n.id IN $ids DETACH DELETE n",
            BTreeMap::from([
                ("file".into(), Value::String(file.into())),
                ("ids".into(), Value::List(ids.into())),
            ]),
        )?;
        conn.query_with_params(
            "MATCH (n:N {file: $file})-[r]->() DELETE r",
            BTreeMap::from([("file".into(), Value::String(file.into()))]),
        )?;
        for n in &nodes {
            conn.query_with_params(
                "MERGE (n:N {id: $id}) SET n.kind = $kind, n.label = $label, n.file = $file, n.ts = $ts",
                BTreeMap::from([
                    ("id".into(), Value::String(n["id"].as_str().unwrap_or("").into())),
                    ("kind".into(), Value::String(n["kind"].as_str().unwrap_or("").into())),
                    ("label".into(), Value::String(n["label"].as_str().unwrap_or("").into())),
                    ("file".into(), Value::String(file.into())),
                    ("ts".into(), Value::String(n["ts"].as_str().unwrap_or("").into())),
                ]),
            )?;
        }
        let edges = op["edges"].as_array().cloned().unwrap_or_default();
        for e in &edges {
            let to = e["to"].as_str().unwrap_or("");
            conn.query_with_params(
                "MERGE (b:N {id: $to}) ON CREATE SET b.kind = 'stub', b.label = $to, b.file = ''",
                BTreeMap::from([("to".into(), Value::String(to.into()))]),
            )?;
        }
        for e in &edges {
            let from = e["from"].as_str().unwrap_or("");
            let to = e["to"].as_str().unwrap_or("");
            let rel = e["kind"].as_str().unwrap_or("link").to_uppercase();
            let cypher = format!(
                "MATCH (a:N {{id: $from}}), (b:N {{id: $to}}) CREATE (a)-[:{rel}]->(b)"
            );
            conn.query_with_params(
                &cypher,
                BTreeMap::from([
                    ("from".into(), Value::String(from.into())),
                    ("to".into(), Value::String(to.into())),
                ]),
            )?;
        }
    }
    conn.commit()?;
    Ok(())
}

fn main() -> relate::Result<()> {
    let args: Vec<String> = std::env::args().collect();
    if args.get(1).map(String::as_str) == Some("serve") {
        return serve(&args[2]);
    }
    let mut stdin = String::new();
    io::stdin().read_to_string(&mut stdin).unwrap();
    let input: Json = serde_json::from_str(&stdin).unwrap_or(Json::Null);
    match args.get(1).map(String::as_str) {
        Some("build") => build(&args[2], &input),
        Some("change") => change(&args[2], &input),
        Some("query") => query(&args[2], &input),
        _ => {
            eprintln!("usage: sync-graph-helper build <db> | change <db> | query <db> | serve <db>");
            Ok(())
        }
    }
}
