// Single entrypoint for the web image. Koyeb Worker services built from this Dockerfile
// must set SERVICE_ROLE=worker (or use Dockerfile.worker); otherwise the web server starts.
const role = (process.env.SERVICE_ROLE ?? 'web').toLowerCase();
if (role === 'worker') { console.log('SERVICE_ROLE=worker: starting the Yonic background worker'); await import('../worker/worker.mjs'); }
else { await import('./express.mjs'); }
