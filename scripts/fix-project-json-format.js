#!/usr/bin/env node

const {
  projectJsonPaths,
  updateProjectJson,
} = require('./shared/project-json.cjs');

try {
  for (const file of projectJsonPaths()) {
    if (updateProjectJson(file, () => {})) {
      console.log(`Fixed formatting for ${file}`);
    }
  }
} catch (error) {
  console.error('Error formatting project.json files:', error);
  process.exitCode = 1;
}
