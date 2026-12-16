const fs = require('fs');
const path = require('path');

const roots = [
  process.cwd(),
  path.join(process.cwd(), 'backend'),
  path.join(__dirname, '..'),
];
const files = ['dist/main.js', 'dist/src/main.js'];

for (const root of roots) {
  for (const file of files) {
    const full = path.resolve(root, file);
    if (fs.existsSync(full)) {
      require(full);
      return;
    }
  }
}

console.error(
  'Impossible de trouver dist/main.js. cwd=',
  process.cwd(),
  'recherché=',
  roots.flatMap((root) => files.map((file) => path.join(root, file))),
);
process.exit(1);
