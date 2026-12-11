require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const dir = path.join(__dirname, '..', 'backups');
fs.mkdirSync(dir, { recursive: true });
const file = path.join(dir, `fixmyunit-${new Date().toISOString().slice(0, 10)}.sql`);

const dump = spawn(
  'mysqldump',
  ['-h', process.env.DB_HOST, '-P', process.env.DB_PORT || '3306', '-u', process.env.DB_USER, '--single-transaction', '--routines', '--triggers', process.env.DB_NAME],
  { env: { ...process.env, MYSQL_PWD: process.env.DB_PASSWORD } }
);
dump.stdout.pipe(fs.createWriteStream(file));
dump.stderr.pipe(process.stderr);
dump.on('error', (err) => {
  console.error('mysqldump not found:', err.message);
  process.exit(1);
});
dump.on('close', (code) => {
  console.log(code === 0 ? `Backup written to ${file}` : `mysqldump failed with code ${code}`);
  process.exit(code);
});
