const fs = require('node:fs');

const projectJsonPaths = () =>
  fs
    .globSync([
      'apps/**/project.json',
      'libs/**/project.json',
      'tools/**/project.json',
    ])
    .sort();

const updateProjectJson = (file, update) => {
  const original = fs.readFileSync(file, 'utf8');
  const project = JSON.parse(original);
  update(project);

  if (project.tags) {
    project.tags.sort();
  }

  const formatted = JSON.stringify(project, null, 2) + '\n';
  if (formatted === original) {
    return false;
  }

  fs.writeFileSync(file, formatted);
  return true;
};

module.exports = { projectJsonPaths, updateProjectJson };
