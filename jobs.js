const { GEMINI_API_KEY, OPENWEBNINJA_API_KEY, APP_PASSWORD, GEMINI_MODEL = 'gemini-3.5-flash-lite', PAGES = '3' } = process.env;

async function analyseResume(pdf) {
  let r, d;
  // overload par doosra model try karo, phir thoda ruk kar dobara
  const models = [GEMINI_MODEL, 'gemini-3.1-flash-lite', GEMINI_MODEL];
  for (const [i, model] of models.entries()) {
    if (i) await new Promise(done => setTimeout(done, i * 2000));
    r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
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
    d = await r.json();
    if (r.ok || ![429, 500, 503].includes(r.status)) break;
  }
  if (!r.ok) throw new Error('Resume analysis failed: ' + d.error?.message);
  const text = d.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('') || '';
  return JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
}

async function search(query, country) {
  const p = new URLSearchParams({ query, country, date_posted: '3days', num_pages: PAGES });
  const r = await fetch('https://api.openwebninja.com/jsearch/search-v2?' + p, {
    headers: { 'x-api-key': OPENWEBNINJA_API_KEY },
    signal: AbortSignal.timeout(35000)
  });
  const d = await r.json();
  if (!r.ok) throw new Error('Job search failed: ' + (d.message || r.status));
  return Array.isArray(d.data) ? d.data : d.data?.jobs || [];
}

const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// JD me maange gaye minimum saal (na likhe ho to null)
export function minYears(text) {
  const re = /(\d{1,2})\s*(?:\+|(?:-|–|to)\s*\d{1,2}\s*\+?)?\s*(?:years?|yrs?)/gi;
  let most = null;
  for (const m of text.matchAll(re)) {
    const near = text.slice(Math.max(0, m.index - 80), m.index + m[0].length + 80);
    if (/experience|\bexp\b/i.test(near) && +m[1] <= 15) most = Math.max(most ?? 0, +m[1]);
  }
  return most;
}

const SENIOR = /\b(senior|sr|lead|principal|staff|manager|architect|director|head)\b/i;
const ATS = /(greenhouse\.io|lever\.co|myworkdayjobs\.com|smartrecruiters\.com|ashbyhq\.com|icims\.com|oraclecloud\.com|successfactors\.|taleo\.net|workable\.com|darwinbox\.|keka\.com|zohorecruit\.)/i;

export function isCareerSite(link, employer = '') {
  try {
    const host = new URL(link).hostname.replace(/^www\./, '');
    const name = employer.toLowerCase().split(/[^a-z0-9]+/)[0];
    return ATS.test(host) || host.startsWith('careers.') ||
      (name.length > 2 && host.split('.').slice(0, -1).some(part => part.includes(name)));
  } catch { return false; }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  const { pdf, location = 'India', experience = 3, password } = req.body || {};
  if (APP_PASSWORD && password !== APP_PASSWORD) return res.status(401).json({ error: 'Wrong password' });
  if (!pdf) return res.status(400).json({ error: 'Resume PDF missing' });
  try {
    const profile = await analyseResume(pdf);
    const queries = profile.titles.slice(0, 3).flatMap(t => {
      const title = t.replace(new RegExp(SENIOR, 'gi'), '').trim();
      return [`${title} jobs in ${location} via linkedin`, `${title} jobs in ${location}`];
    });
    const results = await Promise.allSettled(queries.map(q => search(q, 'in')));
    const ok = results.filter(x => x.status === 'fulfilled');
    if (!ok.length) throw results[0].reason;

    const cutoff = Date.now() / 1000 - 48 * 3600;
    const seen = new Set();
    const linkedinJobs = [], careerJobs = [];
    for (const j of ok.flatMap(x => x.value)) {
      const key = `${j.employer_name}|${j.job_title}`.toLowerCase();
      if (!j.job_posted_at_timestamp || j.job_posted_at_timestamp < cutoff || seen.has(key)) continue;
      const required = minYears(`${j.job_title} ${j.job_description || ''}`);
      if (SENIOR.test(j.job_title) || (required !== null && required > Number(experience))) continue;
      const text = `${j.job_title} ${j.job_description || ''}`;
      const matched = profile.skills.filter(s =>
        new RegExp(`(^|[^a-z0-9])${escape(s)}($|[^a-z0-9])`, 'i').test(text));
      const options = j.apply_options || [];
      const all = [...options, { apply_link: j.job_apply_link }];
      const linkedin = all.find(o => /^https?:\/\/([a-z]+\.)?linkedin\.com\//i.test(o.apply_link || ''));
      const career = all.find(o => isCareerSite(o.apply_link, j.employer_name));
      // career site pehle, jab tak uske 15 poore na ho
      const useCareer = career && careerJobs.length < 15;
      const list = useCareer ? careerJobs : linkedinJobs;
      const pick = useCareer ? career : linkedin;
      if (!pick || list.length >= 15) continue;
      seen.add(key);
      list.push({
        company: j.employer_name,
        title: j.job_title,
        link: pick.apply_link,
        source: useCareer ? 'Career site' : 'LinkedIn',
        experience: required === null ? 'Not mentioned' : `${required}+ yrs`,
        location: j.job_location || '',
        posted: new Date(j.job_posted_at_timestamp * 1000).toISOString(),
        matched: matched.join(', '),
        score: matched.length
      });
    }
    const jobs = [...linkedinJobs, ...careerJobs].sort((a, b) => b.score - a.score);
    res.status(200).json({ profile, jobs, counts: { linkedin: linkedinJobs.length, career: careerJobs.length }, failed: results.length - ok.length });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
}
