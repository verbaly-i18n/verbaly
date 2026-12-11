---
type: regex
target: { source: file, path: src/Header.tsx }
pattern: 'localStorage|document\.cookie|location\.(?:href|assign|replace)'
match: not_contains
---
