#!/usr/bin/env node

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const {
  projectJsonPaths,
  updateProjectJson,
} = require('./shared/project-json.cjs');

const graphDirectory = fs.mkdtempSync(
  path.join(os.tmpdir(), 'nx-project-tags-'),
);

try {
  const graphPath = path.join(graphDirectory, 'graph.json');
  execFileSync('pnpm', ['nx', 'graph', `--file=${graphPath}`], {
    stdio: 'inherit',
  });

  const { graph } = JSON.parse(fs.readFileSync(graphPath, 'utf8'));
  const inferredTags = new Map(
    Object.values(graph.nodes).map(({ data }) => [data.root, data.tags]),
  );

  for (const file of projectJsonPaths()) {
    const root = path.dirname(file);
    const changed = updateProjectJson(file, (project) => {
      const tags = new Set([
        ...(project.tags ?? []),
        ...(inferredTags.get(root) ?? []),
      ]);

      if (root.includes('rule-processors')) {
        if (root.includes('/mass-id/')) {
          tags.add('processor:mass-id');
        } else if (root.includes('/mass/')) {
          tags.add('processor:mass');
        } else if (root.includes('/credit/')) {
          tags.add('processor:credit');
        } else if (root.includes('/mass-certificate/')) {
          tags.add('processor:certificate');
        }
      }

      if (root.startsWith('libs/shared/')) {
        tags.add('scope:shared');
      }

      if (root.includes('methodologies/bold/processors')) {
        tags.add('processor:shared');
      }

      if (tags.size > 0 || project.tags) {
        project.tags = [...tags];
      }
    });

    if (changed) {
      console.log(`Updated tags and formatting for ${file}`);
    }
  }
} catch (error) {
  console.error('Error updating project tags:', error);
  process.exitCode = 1;
} finally {
  fs.rmSync(graphDirectory, { recursive: true, force: true });
}
