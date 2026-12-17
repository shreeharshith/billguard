const fs = require("fs");
let html = fs.readFileSync("index.html", "utf8");
const lines = html.split('\n');
const newLines = [];
// Remove lines 2155-2160 (1-indexed) which are the leftover old dark mode handler
for (let i = 0; i < lines.length; i++) {
  if (i >= 2154 && i <= 2159) {
    continue; // Skip these lines (0-indexed: 2155-2160)
  }
  newLines.push(lines[i]);
}
fs.writeFileSync("index.html", newLines.join('\n'));
console.log("Leftover code removed ok");
