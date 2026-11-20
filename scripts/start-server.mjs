import { spawn } from 'child_process';
import { existsSync } from 'fs';
import path from 'path';

const serverDir = path.resolve('server-files');
const binary = path.join(serverDir, process.platform === 'win32' ? 'ragemp-server.exe' : 'ragemp-server');

if (!existsSync(binary)) {
  console.error(`${binary} not found. Download the RAGE MP server into server-files/ (see README).`);
  process.exit(1);
}

// cwd matters: the server resolves packages/ and client_packages/ relative to it.
spawn(binary, { cwd: serverDir, stdio: 'inherit' }).on('exit', (code) => process.exit(code ?? 0));
