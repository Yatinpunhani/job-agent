const { GEMINI_API_KEY, RAPIDAPI_KEY, APP_PASSWORD, GEMINI_MODEL = 'gemini-3.5-flash-lite', PAGES = '3' } = process.env;

async function analyseResume(pdf) {
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`, {
    method: 'POST',
    headers: { 'x-goog-api-key': GEMINI_API_KEY, 'content-type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [
        { inline_data: { mime_type: 'application/pdf', data: pdf } },
        { text: 'Read this resume. Reply with JSON only: {"titles": [6 short job titles to search, matching the experience level, most relevant first], "skills": [up to 20 technical skills], "years": number}' }
      ] }],
      generationConfig: { responseMimeType: 'application/json' }
    })
  });
  const d = await r.json();
  if (!r.ok) throw new Error('Resume analysis failed: ' + d.error?.message);
  const text = d.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('') || '';
  return JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
}

async function search(query, country) {
  const p = new URLSearchParams({ query, country, date_posted: '3days', num_pages: PAGES });
  const r = await fetch('https://jsearch.p.rapidapi.com/search-v2?' + p, {
    headers: { 'x-rapidapi-key': RAPIDAPI_KEY, 'x-rapidapi-host': 'jsearch.p.rapidapi.com' },
    signal: AbortSignal.timeout(35000)
  });
  const d = await r.json();
  if (!r.ok) throw new Error('Job search failed: ' + (d.message || r.status));
  return Array.isArray(d.data) ? d.data : d.data?.jobs || [];
}

const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  const { pdf, location = 'India', password } = req.body || {};
  if (APP_PASSWORD && password !== APP_PASSWORD) return res.status(401).json({ error: 'Wrong password' });
  if (!pdf) return res.status(400).json({ error: 'Resume PDF missing' });
  try {
    const profile = await analyseResume(pdf);
    const queries = profile.titles.slice(0, 6).map(t => `${t} jobs in ${location}`);
    const results = await Promise.allSettled(queries.map(q => search(q, 'in')));
    const ok = results.filter(x => x.status === 'fulfilled');
    if (!ok.length) throw results[0].reason;

    const cutoff = Date.now() / 1000 - 48 * 3600;
    const seen = new Set();
    const jobs = [];
    for (const j of ok.flatMap(x => x.value)) {
      const key = `${j.employer_name}|${j.job_title}`.toLowerCase();
      if (!j.job_posted_at_timestamp || j.job_posted_at_timestamp < cutoff || seen.has(key)) continue;
      seen.add(key);
      const text = `${j.job_title} ${j.job_description || ''}`;
      const matched = profile.skills.filter(s =>
        new RegExp(`(^|[^a-z0-9])${escape(s)}($|[^a-z0-9])`, 'i').test(text));
      const options = j.apply_options || [];
      const linkedin = options.find(o => /linkedin/i.test(o.publisher));
      jobs.push({
        company: j.employer_name,
        title: j.job_title,
        link: linkedin?.apply_link || j.job_apply_link,
        source: linkedin ? 'LinkedIn' : j.job_publisher,
        location: j.job_location || '',
        posted: new Date(j.job_posted_at_timestamp * 1000).toISOString(),
        matched: matched.join(', '),
        score: matched.length
      });
    }
    jobs.sort((a, b) => b.score - a.score);
    res.status(200).json({ profile, jobs: jobs.slice(0, 50), failed: results.length - ok.length });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
}
