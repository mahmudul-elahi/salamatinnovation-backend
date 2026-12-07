// `wait_ready` relies on the `process.send('ready')` in src/main.ts.
module.exports = {
  apps: [
    {
      name: 'salamat-api',
      script: 'dist/main.js',
      cwd: __dirname,
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      watch: false,
      max_memory_restart: '1G',
      wait_ready: true,
      listen_timeout: 30_000,
      kill_timeout: 10_000,
      exp_backoff_restart_delay: 100,
      max_restarts: 50,
      min_uptime: '20s',
    },
  ],
};
