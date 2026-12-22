// Entry point: the app itself, or with --preview <file or URL> the screenshot tool the AIs run
// (the only way to reach it in the installed app).
if (process.argv.includes('--preview')) await import('./tools/preview.mjs');
else await import('./main.mjs');
