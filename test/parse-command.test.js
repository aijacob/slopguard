import assert from 'node:assert/strict';
import { test } from 'node:test';
import { initializerPackage, parseCommand, parseNpmSpec, parsePypiSpec } from '../src/parse-command.js';

const pk = (r) => r.packages.map((p) => `${p.ecosystem}:${p.name}`);

// [command, expected packages, extra expectations]
const CASES = [
  // npm family
  ['npm install lodash', ['npm:lodash']],
  ['npm i lodash', ['npm:lodash']],
  ['npm add lodash', ['npm:lodash']],
  ['npm isntall lodash', ['npm:lodash']],
  ['npm i -D @types/node@20 lodash', ['npm:@types/node', 'npm:lodash']],
  ['cd app && npm i -D @types/node@20 lodash', ['npm:@types/node', 'npm:lodash'], { cwd: 'app' }],
  ['npm install --save-dev typescript@^5.4.0', ['npm:typescript']],
  ['npm i -g npm@latest', ['npm:npm']],
  ['npm i -E react@18.3.1 react-dom@18.3.1', ['npm:react', 'npm:react-dom']],
  ['npm install @scope/pkg@^2', ['npm:@scope/pkg']],
  ['npm --prefix ./web install vite', ['npm:vite']],
  ['npm i -w packages/api zod', ['npm:zod']],
  ['npm install "left-pad@1.3.0"', ['npm:left-pad']],
  ["npm install 'chalk@>=5'", ['npm:chalk']],
  ['npm i my-alias@npm:real-pkg@^1', ['npm:real-pkg']],
  ['npm i ./local-pkg ../sibling /abs/path', [], { skipped: 3 }],
  ['npm i git+https://github.com/a/b.git github:a/b user/repo', [], { skipped: 3 }],
  ['npm i https://example.com/pkg.tgz pkg.tgz', [], { skipped: 2 }],
  ['npm i file:../x workspace:* link:../y', [], { skipped: 3 }],
  ['npm install', [], { manifest: ['npm'] }],
  ['npm i --no-audit', [], { manifest: ['npm'] }],
  ['npm ci', []],
  ['npm run build', []],
  ['npm test && npm i lodash', ['npm:lodash']],
  ['npm i --registry https://npm.internal.corp/ private-pkg', [], { skipped: 1 }],
  ['npm create vite@latest my-app', ['npm:create-vite']],
  ['npm init @angular', ['npm:@angular/create']],
  ['npm init react-app my-app', ['npm:create-react-app']],
  ['npm exec --package=cowsay -- cowsay hi', ['npm:cowsay']],
  ['npm x -- prettier --write .', ['npm:prettier']],
  ['npx -y create-vite@latest', ['npm:create-vite'], { exec: true }],
  ['npx --yes -- create-next-app@latest web', ['npm:create-next-app']],
  ['npx -p typescript -p ts-node ts-node script.ts', ['npm:typescript', 'npm:ts-node']],
  ['npx prettier --write "src/**/*.ts"', ['npm:prettier']],
  ['npx ./node_modules/.bin/tsc', [], { skipped: 1 }],
  ['pnpm add -D vitest', ['npm:vitest']],
  ['pnpm add --filter web @tanstack/react-query', ['npm:@tanstack/react-query']],
  ['pnpm install', [], { manifest: ['npm'] }],
  ['pnpm i zod', ['npm:zod']],
  ['pnpm dlx create-t3-app@latest', ['npm:create-t3-app']],
  ['pnpx degit user/repo', ['npm:degit']],
  ['pnpm create astro', ['npm:create-astro']],
  ['yarn add react', ['npm:react']],
  ['yarn add -D eslint prettier', ['npm:eslint', 'npm:prettier']],
  ['yarn global add serve', ['npm:serve']],
  ['yarn', [], { manifest: ['npm'] }],
  ['yarn install --frozen-lockfile', [], { manifest: ['npm'] }],
  ['yarn dlx @angular/cli new app', ['npm:@angular/cli']],
  ['yarn create next-app', ['npm:create-next-app']],
  ['yarn build', []],
  ['bun add zod', ['npm:zod']],
  ['bun add -d @types/bun', ['npm:@types/bun']],
  ['bun install hono', ['npm:hono']],
  ['bun install', [], { manifest: ['npm'] }],
  ['bunx cowsay hello', ['npm:cowsay']],
  ['bun x prettier .', ['npm:prettier']],
  // Python
  ['pip install requests', ['pypi:requests']],
  ['pip3 install requests', ['pypi:requests']],
  ["sudo -E pip3 install 'requests[socks]>=2'", ['pypi:requests']],
  ['pip install requests>=2.0 Django==4.2 flask~=3.0', ['pypi:requests', 'pypi:Django', 'pypi:flask']],
  ['pip install -U pip setuptools wheel', ['pypi:pip', 'pypi:setuptools', 'pypi:wheel']],
  ['pip install --upgrade "numpy<2" pandas', ['pypi:numpy', 'pypi:pandas']],
  ['python -m pip install httpx', ['pypi:httpx']],
  ['python3 -m pip install --user rich', ['pypi:rich']],
  ['py -3.12 -m pip install black', ['pypi:black']],
  ['pip3.11 install pytest', ['pypi:pytest']],
  ['pip install -r requirements.txt', [], { req: ['requirements.txt'] }],
  ['pip install -rrequirements-dev.txt', [], { req: ['requirements-dev.txt'] }],
  ['pip install --requirement=reqs/base.txt', [], { req: ['reqs/base.txt'] }],
  ['pip install -e .', [], { skipped: 1 }],
  ['pip install ./dist/pkg-1.0-py3-none-any.whl', [], { skipped: 1 }],
  ['pip install git+https://github.com/psf/requests.git', [], { skipped: 1 }],
  ['pip install "pkg @ https://example.com/pkg.zip"', [], { skipped: 1 }],
  ['pip install -i https://pypi.internal.corp/simple private-lib', [], { skipped: 1 }],
  ['pip install --extra-index-url https://download.pytorch.org/whl/cu121 torch', ['pypi:torch']],
  ['pip install -t ./vendor six', ['pypi:six']],
  ['pip freeze > requirements.txt', []],
  ['uv add httpx', ['pypi:httpx']],
  ['uv add --dev pytest ruff', ['pypi:pytest', 'pypi:ruff']],
  ['uv add -r requirements.txt', [], { req: ['requirements.txt'] }],
  ['uv pip install fastapi uvicorn[standard]', ['pypi:fastapi', 'pypi:uvicorn']],
  ['uv pip install -r requirements.lock', [], { req: ['requirements.lock'] }],
  ['uvx ruff@latest check .', ['pypi:ruff']],
  ['uvx --from httpie http GET example.com', ['pypi:httpie']],
  ['uvx --with mkdocs-material mkdocs serve', ['pypi:mkdocs', 'pypi:mkdocs-material']],
  ['uv tool install black', ['pypi:black']],
  ['uv tool run pycowsay hi', ['pypi:pycowsay']],
  ['uv sync', [], { manifest: ['pypi'] }],
  ['pipx install poetry', ['pypi:poetry']],
  ['pipx run --spec cowsay cowsay moo', ['pypi:cowsay']],
  ['pipx run pycowsay moo', ['pypi:pycowsay']],
  ['pipx inject poetry poetry-plugin-export', ['pypi:poetry-plugin-export']],
  ['poetry add requests@^2.31', ['pypi:requests']],
  ['poetry add --group dev pytest@latest "black>=24"', ['pypi:pytest', 'pypi:black']],
  ['poetry add --source internal corp-lib', [], { skipped: 1 }],
  ['poetry install', [], { manifest: ['pypi'] }],
  ['pdm add httpx', ['pypi:httpx']],
  ['pdm add -dG test pytest', ['pypi:pytest']],
  // Rust
  ['cargo add serde', ['crates:serde']],
  ['cargo add serde@1.0 serde_json --features derive', ['crates:serde', 'crates:serde_json']],
  ['cargo add tokio -F full', ['crates:tokio']],
  ['cargo add --dev pretty_assertions', ['crates:pretty_assertions']],
  ['cargo add --path ../mylib mylib', [], { skipped: 1 }],
  ['cargo add --git https://github.com/a/b b', [], { skipped: 1 }],
  ['cargo install ripgrep', ['crates:ripgrep']],
  ['cargo +nightly install cargo-expand --locked', ['crates:cargo-expand']],
  ['cargo install --path .', []],
  ['cargo build --release', []],
  // Go
  ['go get github.com/spf13/cobra@v1.8.0', ['go:github.com/spf13/cobra']],
  ['go get -u golang.org/x/net', ['go:golang.org/x/net']],
  ['go install golang.org/x/tools/gopls@latest', ['go:golang.org/x/tools/gopls']],
  ['go get ./...', [], { skipped: 1 }],
  ['go get github.com/old/dep@none', [], { skipped: 1 }],
  ['go run github.com/air-verse/air@latest', ['go:github.com/air-verse/air']],
  ['go run main.go', []],
  ['go build ./...', []],
  // Ruby
  ['gem install rails', ['rubygems:rails']],
  ['gem install rails -v 7.1.0 --no-document', ['rubygems:rails']],
  ['gem install bundler:2.5.0', ['rubygems:bundler']],
  ['gem install ./pkg/mygem-1.0.gem', [], { skipped: 1 }],
  ['bundle add pry --group development', ['rubygems:pry']],
  ['bundle add rails --github rails/rails', [], { skipped: 1 }],
  ['bundle install', [], { manifest: ['rubygems'] }],
  ['bundle exec rspec', []],
  // Shell structure
  ['FOO=1 BAR="x y" npm i lodash', ['npm:lodash']],
  ['env NODE_ENV=production npm i express', ['npm:express']],
  ['sudo -u deploy npm i -g pm2', ['npm:pm2']],
  ['time npm i lodash', ['npm:lodash']],
  ['npm i a1 || pip install b2', ['npm:a1', 'pypi:b2']],
  ['npm i a1; pip install b2', ['npm:a1', 'pypi:b2']],
  ['curl -s https://x.y | npm i lodash', ['npm:lodash']],
  ['npm i lodash > /dev/null 2>&1', ['npm:lodash']],
  ['npm i lodash 2>&1 | tee log.txt', ['npm:lodash']],
  ['(cd web && npm i vite)', ['npm:vite']],
  ['echo "$(npm i sneaky-pkg)"', ['npm:sneaky-pkg']],
  ['echo `pip install backtick-pkg`', ['pypi:backtick-pkg']],
  ['npm i lodash \\\n  express', ['npm:lodash', 'npm:express']],
  ['npm i lodash # and express later', ['npm:lodash']],
  ['/usr/local/bin/npm i lodash', ['npm:lodash']],
  ['npm.cmd install lodash', ['npm:lodash']],
  ['corepack pnpm add zod', ['npm:zod']],
  ['npm i lodash>out.txt', ['npm:lodash']],
  ['cat > README.md <<EOF\nRun npm install not-a-command\nEOF\nnpm i zod', ['npm:zod']],
  ['cat <<-"END" > notes.txt\n\tpip install nothing-here\n\tEND', []],
  ['bash <<EOF\nnpm i from-script\nEOF', ['npm:from-script']],
  ['sudo bash -s <<\'X\'\npip install inside-heredoc\nX', ['pypi:inside-heredoc']],
  ['(cd web && npm i vite) && npm i zod', ['npm:vite', 'npm:zod']],
  ['echo "`npm i quoted-backtick`"', ['npm:quoted-backtick']],
  ['git commit -m "npm install foo"', []],
  ['echo pip install requests', []],
  ['grep -r "go get" .', []],
  ['', []],
];

test(`command parser covers ${CASES.length} cases`, () => {
  assert.ok(CASES.length >= 60);
});

for (const [cmd, expected, extra = {}] of CASES) {
  test(`parse: ${JSON.stringify(cmd)}`, () => {
    const r = parseCommand(cmd);
    assert.deepEqual(pk(r).sort(), [...expected].sort());
    if (extra.cwd !== undefined) for (const p of r.packages) assert.equal(p.cwd, extra.cwd);
    if (extra.exec) assert.ok(r.packages.every((p) => p.exec));
    if (extra.req) assert.deepEqual(r.requirementFiles.map((x) => x.path), extra.req);
    if (extra.manifest) assert.deepEqual(r.manifestChecks.map((x) => x.ecosystem), extra.manifest);
    if (extra.skipped !== undefined) assert.equal(r.skipped.length, extra.skipped, JSON.stringify(r.skipped));
  });
}

test('a cd inside a subshell does not leak out of it', () => {
  const r = parseCommand('(cd web && npm i vite) && npm i zod');
  assert.deepEqual(r.packages.map((p) => [p.name, p.cwd]), [['vite', 'web'], ['zod', '']]);
});

test('npm spec parsing', () => {
  assert.deepEqual(parseNpmSpec('@scope/pkg@^2'), { name: '@scope/pkg', version: '^2' });
  assert.deepEqual(parseNpmSpec('pkg@1.2'), { name: 'pkg', version: '1.2' });
  assert.equal(parseNpmSpec('alias@npm:@real/thing@3').name, '@real/thing');
  assert.ok(parseNpmSpec('@scope').skip);
  assert.ok(parseNpmSpec('Has Space').skip);
});

test('pypi spec parsing', () => {
  assert.equal(parsePypiSpec('requests[socks]>=2').name, 'requests');
  assert.equal(parsePypiSpec('zope.interface==6.0').name, 'zope.interface');
  assert.equal(parsePypiSpec('pkg ; python_version < "3.9"').name, 'pkg');
  assert.ok(parsePypiSpec('pkg @ https://x/y.whl').skip);
  assert.ok(parsePypiSpec('not a name!').skip);
});

test('initializer package names follow npm init rules', () => {
  assert.equal(initializerPackage('vite@latest'), 'create-vite@latest');
  assert.equal(initializerPackage('@angular'), '@angular/create');
  assert.equal(initializerPackage('@usr/foo'), '@usr/create-foo');
  assert.equal(initializerPackage('user/template'), null);
});
