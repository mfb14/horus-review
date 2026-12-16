// Interactive questions for the installer. With yes:true every question returns its
// default without asking, except questions marked autoYes:false, which return false
// (the installer never installs software without an explicit "yes").
import readline from 'node:readline/promises';

export function createAsker({ yes = false, input = process.stdin, output = process.stdout } = {}) {
  let rl = null;
  const ask = async (q) => {
    if (!rl) rl = readline.createInterface({ input, output });
    return (await rl.question(q)).trim();
  };
  return {
    async confirm(question, defaultYes = true, { autoYes = true } = {}) {
      if (yes) {
        const answer = autoYes ? defaultYes : false;
        output.write(`${question} ${answer ? '[yes]' : '[no]'}\n`);
        return answer;
      }
      const a = (await ask(`${question} ${defaultYes ? '[E/h | Y/n]' : '[e/H | y/N]'} `)).toLowerCase();
      if (!a) return defaultYes;
      return ['e', 'evet', 'y', 'yes'].includes(a);
    },
    async choose(question, options, defaultIndex = 0) {
      if (yes || options.length <= 1) {
        output.write(`${question} ${options[defaultIndex] ?? ''}\n`);
        return options[defaultIndex];
      }
      output.write(question + '\n');
      options.forEach((o, i) => output.write(`  ${i + 1}) ${o}${i === defaultIndex ? '  *' : ''}\n`));
      const a = await ask(`> [${defaultIndex + 1}] `);
      const n = Number.parseInt(a, 10);
      if (Number.isInteger(n) && n >= 1 && n <= options.length) return options[n - 1];
      if (options.includes(a)) return a;
      return options[defaultIndex];
    },
    async text(question, defaultValue = '') {
      if (yes) return defaultValue;
      const a = await ask(`${question}${defaultValue ? ` [${defaultValue}]` : ''} `);
      return a || defaultValue;
    },
    close() {
      rl?.close();
    },
  };
}
