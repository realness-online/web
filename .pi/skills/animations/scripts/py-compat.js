/**
 * Python's `random` (Mersenne Twister, `seed(int)`, `random()`, `uniform()`,
 * `sample()`), so a port draws the same numbers as the script it replaces.
 * @param {number} seed a non-negative integer below 2^32
 */
export const python_random = seed => {
  const N = 624,
    M = 397
  const mt = new Uint32Array(N)
  let mti = N + 1
  const init_genrand = s => {
    mt[0] = s >>> 0
    for (mti = 1; mti < N; mti++) {
      const prev = mt[mti - 1] ^ (mt[mti - 1] >>> 30)
      mt[mti] = (Math.imul(1812433253, prev) + mti) >>> 0
    }
  }
  const init_by_array = key => {
    init_genrand(19650218)
    let i = 1,
      j = 0
    for (let k = Math.max(N, key.length); k; k--) {
      const prev = mt[i - 1] ^ (mt[i - 1] >>> 30)
      mt[i] = ((mt[i] ^ Math.imul(prev, 1664525)) + key[j] + j) >>> 0
      i++
      j++
      if (i >= N) {
        mt[0] = mt[N - 1]
        i = 1
      }
      if (j >= key.length) j = 0
    }
    for (let k = N - 1; k; k--) {
      const prev = mt[i - 1] ^ (mt[i - 1] >>> 30)
      mt[i] = ((mt[i] ^ Math.imul(prev, 1566083941)) - i) >>> 0
      i++
      if (i >= N) {
        mt[0] = mt[N - 1]
        i = 1
      }
    }
    mt[0] = 0x80000000
  }
  const genrand = () => {
    if (mti >= N) {
      for (let k = 0; k < N; k++) {
        const y = (mt[k] & 0x80000000) | (mt[(k + 1) % N] & 0x7fffffff)
        mt[k] = mt[(k + M) % N] ^ (y >>> 1) ^ (y & 1 ? 0x9908b0df : 0)
      }
      mti = 0
    }
    let y = mt[mti++]
    y ^= y >>> 11
    y ^= (y << 7) & 0x9d2c5680
    y ^= (y << 15) & 0xefc60000
    y ^= y >>> 18
    return y >>> 0
  }
  init_by_array([seed >>> 0])
  const random = () => ((genrand() >>> 5) * 67108864 + (genrand() >>> 6)) / 9007199254740992
  const getrandbits = k => genrand() >>> (32 - k)
  const randbelow = n => {
    const k = n.toString(2).length
    let r = getrandbits(k)
    while (r >= n) r = getrandbits(k)
    return r
  }
  return {
    random,
    uniform: (a, b) => a + (b - a) * random(),
    /** @template T @param {T[]} population @param {number} k */
    sample: (population, k) => {
      const n = population.length
      const result = new Array(k)
      let setsize = 21
      if (k > 5) setsize += 4 ** Math.ceil(Math.log(k * 3) / Math.log(4))
      if (n <= setsize) {
        const pool = [...population]
        for (let i = 0; i < k; i++) {
          const j = randbelow(n - i)
          result[i] = pool[j]
          pool[j] = pool[n - i - 1]
        }
      } else {
        const selected = new Set()
        for (let i = 0; i < k; i++) {
          let j = randbelow(n)
          while (selected.has(j)) j = randbelow(n)
          selected.add(j)
          result[i] = population[j]
        }
      }
      return result
    }
  }
}

/** Python's `'%.Nf'`: exact ties round to even. @param {number} x @param {number} digits */
export const fixed = (x, digits) => {
  if (Object.is(x, -0)) return `-${(0).toFixed(digits)}`
  const scaled = x * 10 ** digits
  const floor = Math.floor(scaled)
  if (scaled - floor === 0.5 && Number.isFinite(scaled) && Math.abs(scaled) < 2 ** 52) {
    const even = floor % 2 === 0 ? floor : floor + 1
    return (even / 10 ** digits).toFixed(digits)
  }
  return x.toFixed(digits)
}

/** Python's `'%g'`: six significant digits, no trailing zeros. @param {number} x */
export const general = x => {
  if (x === 0) return Object.is(x, -0) ? '-0' : '0'
  const exponent = Math.floor(Math.log10(Math.abs(Number(x.toPrecision(6)))))
  if (exponent < -4 || exponent >= 6) {
    const [mantissa, power] = x.toExponential(5).split('e')
    const trimmed = mantissa.includes('.') ? mantissa.replace(/0+$/, '').replace(/\.$/, '') : mantissa
    const sign = power.startsWith('-') ? '-' : '+'
    return `${trimmed}e${sign}${power.replace(/^[+-]/, '').padStart(2, '0')}`
  }
  const text = x.toFixed(Math.max(0, 5 - exponent))
  return text.includes('.') ? text.replace(/0+$/, '').replace(/\.$/, '') : text
}
