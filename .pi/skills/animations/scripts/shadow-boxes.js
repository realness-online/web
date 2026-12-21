/**
 * 6 shadows. Asks a vision model for the boxes of cast shadows. Paid model; runs only with PAID=yes.
 *   node shadow-boxes.js chrome.png labels.json shadow-boxes.json
 */
import { readFileSync, writeFileSync } from 'node:fs'

if (process.env.PAID !== 'yes') {
  console.error('paid model: rerun with PAID=yes after Scott clears it')
  process.exit(4)
}

const [image_file, labels_json, out] = process.argv.slice(2)
const image = readFileSync(image_file).toString('base64')
const casters = JSON.parse(readFileSync(labels_json, 'utf8'))
  .filter(o => !['?', 'shadow', 'sky'].includes(o.name))
  .map(o => o.id)
const prompt = `This is a posterized street photo. Find every cast shadow: dark areas on the ground or a wall where an object blocks the sun. Leave out the dark side of an object itself.
For each cast shadow give its box and the object that casts it. Name the caster with one of these ids: ${casters.join(', ')}. Use "offscreen" when the caster is outside the picture.
Answer only JSON: [{"box_2d": [ymin, xmin, ymax, xmax], "caster": "id"}], with coordinates from 0 to 1000.`

const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
  method: 'POST',
  signal: AbortSignal.timeout(100_000),
  headers: {
    authorization: `Bearer ${process.env.OPENROUTER_API_KEY.trim()}`,
    'content-type': 'application/json'
  },
  body: JSON.stringify({
    model: 'google/gemini-2.5-pro',
    max_tokens: 20000,
    temperature: 0,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: prompt },
          { type: 'image_url', image_url: { url: `data:image/png;base64,${image}` } }
        ]
      }
    ]
  })
})
const body = await res.json()
const text = body.choices?.[0]?.message?.content
if (!text) throw new Error(JSON.stringify(body).slice(0, 800))
const found = JSON.parse(text.slice(text.indexOf('['), text.lastIndexOf(']') + 1))
writeFileSync(out, JSON.stringify(found, null, 1))
console.log(JSON.stringify(found))
