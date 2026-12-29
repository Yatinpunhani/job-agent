# Job agent - deploy steps

1. Keys lo:
   - GEMINI_API_KEY: aistudio.google.com (free tier)
   - OPENWEBNINJA_API_KEY: app.openwebninja.com par JSearch ka free plan
2. GitHub par naya repo banao > "uploading an existing file" > index.html, jobs.js, vercel.json, package.json, README.md upload karke commit karo.
3. vercel.com > Add New Project > repo import karo (framework: Other).
4. Environment Variables me dono keys aur APP_PASSWORD (apni marzi ka) daalo, phir Deploy.

APP_PASSWORD zaroor set karo, warna URL wala koi bhi tumhari API credits use kar sakta hai.

Note: har run me lagbhag 18 JSearch requests (6 searches x 3 pages) lag sakti hain. Free quota bachane ke liye env PAGES=2 set kar sakte ho.
