const fs = require('fs');
const path = require('path');
const { format } = require('oxfmt');
const formatConfig = require('../.oxfmtrc.json');

const flatten = (obj, target, prefix) => {
  ((target = target || {}), (prefix = prefix || ''));

  Object.keys(obj).forEach(function (key) {
    if (typeof obj[key] === 'object' && obj[key] !== null) {
      flatten(obj[key], target, prefix + key + '.');
    } else {
      return (target[prefix + key] = 'string');
    }
  });

  return target;
};

const strings = fs.readFileSync(
  path.resolve(process.cwd(), 'src/i18n/languages/en/strings.json'),
  'utf8',
);

const stringTypes = `/**\n * This file is auto-generated\n */\n\n

export interface StringMap ${JSON.stringify(flatten(JSON.parse(strings)))}

`;

async function writeStringTypes() {
  const outputPath = path.resolve(process.cwd(), 'src/i18n/types/index.ts');
  const { code, errors } = await format(outputPath, stringTypes, formatConfig);

  if (errors.length > 0) {
    throw new Error(
      errors.map(error => error.codeframe || error.message).join('\n'),
    );
  }

  await fs.promises.writeFile(outputPath, code);
}

writeStringTypes().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
