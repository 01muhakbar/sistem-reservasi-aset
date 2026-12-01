const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const rootDir = path.resolve(__dirname, '..');
const backendDir = path.join(rootDir, 'backend');
const frontendDir = path.join(rootDir, 'frontend');

function run(command, cwd, extraEnv = {}) {
  console.log(`\n> [${path.basename(cwd)}] ${command}`);
  execSync(command, {
    cwd,
    stdio: 'inherit',
    env: { ...process.env, ...extraEnv },
  });
}

if (!fs.existsSync(path.join(backendDir, 'node_modules', 'typescript'))) {
  run('npm install --include=dev --no-audit --no-fund', backendDir, {
    NODE_ENV: 'development',
  });
}

if (
  !fs.existsSync(path.join(frontendDir, 'node_modules', 'typescript')) ||
  !fs.existsSync(path.join(frontendDir, 'node_modules', '@tailwindcss', 'postcss'))
) {
  run('npm install --include=dev --no-audit --no-fund', frontendDir, {
    NODE_ENV: 'development',
  });
}

run('npm run build', backendDir);

// In unified single-domain mode, force same-origin relative API paths unless a remote HTTPS API URL is explicitly kept.
const rawPublicApiUrl = (process.env.NEXT_PUBLIC_API_URL || '').trim();
const resolvedFrontendApiUrl =
  rawPublicApiUrl && !rawPublicApiUrl.includes('localhost') && !rawPublicApiUrl.includes('127.0.0.1')
    ? rawPublicApiUrl
    : '';

run('npm run build -- --webpack', frontendDir, {
  NODE_ENV: 'production',
  NEXT_TELEMETRY_DISABLED: '1',
  UNIFIED_SERVER: 'true',
  NEXT_PUBLIC_API_URL: resolvedFrontendApiUrl,
});

console.log('\nUnified build completed successfully.');
