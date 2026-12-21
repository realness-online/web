/**
 * 9 hidden. Nano Banana paints a street image. Paid model; runs only with PAID=yes.
 *   node street-paint.js [street-in.png] ...
 */
import { readFileSync, writeFileSync } from 'node:fs'
if (process.env.PAID !== 'yes') {
  console.error('paid model: rerun with PAID=yes after Scott clears it')
  process.exit(4)
}
const dir = process.cwd() + '/'
const image = readFileSync(dir + (process.argv[2] ?? 'street-in.png')).toString('base64')
const guide = process.argv.slice(5).map(file => ({
  type: 'image_url',
  image_url: { url: `data:image/png;base64,${readFileSync(dir + file).toString('base64')}` }
}))
const prompt =
  process.argv[3] ??
  `Edit this image. Remove every vehicle: the white pickup truck at left, the small car in the middle, and the dark SUV at right, plus the far SUV. Paint the empty street, curb, sidewalk, and building base that were behind them, continuing the lines and light of the scene. Keep everything else exactly the same: the trees, the light pole, the signs, the tower, the sky, the scooters, and the flat painted poster style with hard-edged color shapes. Same framing and size.`
const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
  method: 'POST',
  headers: { authorization: `Bearer ${process.env.OPENROUTER_API_KEY.trim()}`, 'content-type': 'application/json' },
  body: JSON.stringify({
    model: 'google/gemini-2.5-flash-image',
    modalities: ['image', 'text'],
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: prompt },
          { type: 'image_url', image_url: { url: `data:image/png;base64,${image}` } },
          ...guide
        ]
      }
    ]
  })
})
const body = await res.json()
const url = body.choices?.[0]?.message?.images?.[0]?.image_url?.url
if (!url) throw new Error(JSON.stringify(body).slice(0, 800))
writeFileSync(dir + (process.argv[4] ?? 'street-empty.png'), Buffer.from(url.split(',')[1], 'base64'))
console.log('ok', body.usage?.cost ?? '')
