// Tiny fake Gemini + Groq server used by the smoke test (no real keys needed).
import http from 'node:http';
export function startMock(port) {
  return new Promise(res => {
    const s = http.createServer((req, rs) => {
      let b = []; req.on('data', d => b.push(d)); req.on('end', () => {
        const body = Buffer.concat(b);
        rs.setHeader('Content-Type', 'application/json');
        if (req.url.includes('/audio/transcriptions')) return rs.end(JSON.stringify({ text: 'Here are five movies you must watch: Inception, Parasite, Whiplash, Arrival and Heat.', language: 'en', duration: 6 }));
        if (req.url.includes(':generateContent')) {
          const txt = body.toString();
          const searching = txt.includes('googleSearch');
          const isAnalysis = txt.includes('analysis engine'); const isMem = txt.includes('long-term memory');
          const out = isMem ? JSON.stringify({ facts: ['Likes sci-fi movies'], summary: 'Talked about movies.' }) : searching ? JSON.stringify([{ name: 'Inception', what: 'A 2010 film.', uses: 'Watch for fun.', link: '' }])
            : isAnalysis ? JSON.stringify({ title: 'Five movies to watch', kind: 'recommendations', summary: 'Five film picks.', key_points: ['Watch them'], recommendations: ['Inception', 'Parasite', 'Whiplash', 'Arrival', 'Heat'].map(n => ({ name: n, type: 'movie', why: 'Great', year: '' })), steps: [], facts: [], entities_to_research: [{ name: 'Inception', kind: 'movie' }], tags: ['movies'], language: 'en' })
            : 'Hello from the mock Gemini.';
          return rs.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: out }] }, groundingMetadata: searching ? { groundingChunks: [{ web: { uri: 'https://example.com', title: 'Example' } }] } : undefined }] }));
        }
        rs.statusCode = 404; rs.end('{}');
      });
    }).listen(port, () => res(s));
  });
}
