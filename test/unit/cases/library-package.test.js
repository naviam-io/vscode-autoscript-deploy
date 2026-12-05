/*
 * Verifies the @naviam/maximo-dev-tools-library package manifest, packed file list, and
 * side-effect-free programmatic webpack bundle for downstream Nashorn TypeScript consumers.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..');
const LIB_DIR = path.join(REPO_ROOT, 'resources', 'library');
const requireFromLib = createRequire(path.join(LIB_DIR, 'package.json'));

describe('@naviam/maximo-dev-tools-library package', () => {
    it('declares package metadata, matching version, and zero runtime dependencies', () => {
        const rootPkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));
        const cliPkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'cli', 'package.json'), 'utf8'));
        const libRaw = fs.readFileSync(path.join(LIB_DIR, 'package.json'), 'utf8');
        const libPkg = JSON.parse(libRaw);

        assert.strictEqual(libPkg.name, '@naviam/maximo-dev-tools-library');
        assert.strictEqual(libPkg.version, rootPkg.version);
        assert.strictEqual(libPkg.version, cliPkg.version);
        assert.strictEqual(libPkg.types, 'src/index.ts');
        assert.deepStrictEqual(libPkg.publishConfig, {
            registry: 'https://pkgs.dev.azure.com/naviamio/_packaging/naviamio/npm/registry/'
        });
        assert.deepStrictEqual(libPkg.dependencies || {}, {});
    });

    it('packs TypeScript sources, declarations, runtime-globals.ts and the MDT schemas without build config', () => {
        const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
        const output = execFileSync(npmCmd, ['pack', '--dry-run', '--json'], {
            cwd: LIB_DIR,
            encoding: 'utf8',
            shell: process.platform === 'win32'
        });
        // npm 12 keys the pack output by package name; earlier versions return an array.
        const [packed] = Object.values(JSON.parse(output));
        const files = new Set(packed.files.map((entry) => entry.path));

        for (const expected of [
            'package.json',
            'runtime-globals.ts',
            'globals.d.ts',
            'manage.d.ts',
            'manage-declarations.d.ts',
            'manage-facade.d.ts',
            'nashorn.d.ts',
            'src/index.ts',
            'schemas/manifest-schema.json',
            'schemas/deploy-schema.json'
        ]) {
            assert.ok(files.has(expected), 'Expected packed tarball to contain ' + expected);
        }

        for (const forbidden of ['webpack.config.js', '.babelrc', 'tsconfig.json', 'package-lock.json', 'LICENSE']) {
            assert.ok(!files.has(forbidden), 'Expected packed tarball to exclude ' + forbidden);
        }
        assert.ok(![...files].some((file) => file.startsWith('node_modules/')), 'Expected packed tarball to exclude node_modules/');
    });

    it('bundles cleanly from the packed tarball for a TypeScript consumer without MDT scriptConfig or HTTP auto-dispatch', async () => {
        const webpack = requireFromLib('webpack');
        const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
        const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdt-lib-consumer-'));
        const pkgDir = path.join(workDir, 'node_modules', '@naviam', 'maximo-dev-tools-library');
        const srcDir = path.join(workDir, 'src');
        const outDir = path.join(workDir, 'dist');
        const outFile = 'consumer.bundle.js';

        try {
            fs.mkdirSync(pkgDir, { recursive: true });
            fs.mkdirSync(srcDir, { recursive: true });
            fs.mkdirSync(outDir, { recursive: true });

            execFileSync(npmCmd, ['pack', '--pack-destination', workDir], {
                cwd: LIB_DIR,
                stdio: 'pipe',
                shell: process.platform === 'win32'
            });
            const tgz = fs.readdirSync(workDir).find((name) => name.endsWith('.tgz'));
            assert.ok(tgz, 'Expected npm pack to write a .tgz archive');
            execFileSync('tar', ['-xzf', path.join(workDir, tgz), '--strip-components=1', '-C', pkgDir]);

            const tsconfigPath = path.join(workDir, 'tsconfig.json');
            fs.writeFileSync(
                tsconfigPath,
                JSON.stringify({
                    compilerOptions: {
                        ignoreDeprecations: '6.0',
                        target: 'ES5',
                        module: 'ES2015',
                        lib: ['ES5', 'ES2015.Promise', 'ES2015'],
                        esModuleInterop: true,
                        strict: false,
                        noImplicitAny: false,
                        skipLibCheck: true,
                        moduleResolution: 'bundler',
                        types: []
                    },
                    include: ['src/**/*']
                })
            );

            const entryPath = path.join(srcDir, 'entry.ts');
            fs.writeFileSync(
                entryPath,
                [
                    "import '@naviam/maximo-dev-tools-library/runtime-globals';",
                    'export {',
                    '    adminStatus,',
                    '    applyDbConfig,',
                    '    deployConfig,',
                    '    deployForm,',
                    '    deployReport,',
                    '    deployScreen,',
                    '    deployScript,',
                    '    extractConfigObject,',
                    '    listConfigObjects,',
                    '    runDeployScript,',
                    '    setAdminMode',
                    "} from '@naviam/maximo-dev-tools-library';"
                ].join('\n')
            );

            const compiler = webpack({
                context: workDir,
                mode: 'development',
                target: ['web', 'es5'],
                devtool: false,
                entry: './src/entry.ts',
                output: {
                    filename: outFile,
                    path: outDir,
                    library: {
                        name: 'ConsumerLibrary',
                        type: 'assign'
                    },
                    globalObject: 'this',
                    iife: false,
                    scriptType: false,
                    environment: {
                        arrowFunction: false,
                        const: false,
                        destructuring: false,
                        forOf: false,
                        asyncFunction: false,
                        bigIntLiteral: false,
                        dynamicImport: false,
                        module: false
                    }
                },
                module: {
                    rules: [
                        {
                            test: /\.ts$/,
                            use: [
                                {
                                    loader: requireFromLib.resolve('ts-loader'),
                                    options: {
                                        allowTsInNodeModules: true,
                                        configFile: tsconfigPath
                                    }
                                }
                            ],
                            exclude: /node_modules\/(?!@naviam\/maximo-dev-tools-library)/
                        },
                        {
                            test: /\.js$/,
                            use: {
                                loader: requireFromLib.resolve('babel-loader'),
                                options: {
                                    presets: [
                                        [
                                            requireFromLib.resolve('@babel/preset-env'),
                                            {
                                                targets: { ie: '11' },
                                                modules: false,
                                                useBuiltIns: false
                                            }
                                        ]
                                    ]
                                }
                            }
                        }
                    ]
                },
                resolve: {
                    extensions: ['.ts', '.js']
                },
                plugins: [
                    new webpack.BannerPlugin({
                        banner: 'var global = this;\nvar window = this;\n',
                        raw: true,
                        entryOnly: true
                    }),
                    {
                        apply(comp) {
                            comp.hooks.thisCompilation.tap('ReplaceGlobalSelfPlugin', (compilation) => {
                                compilation.hooks.processAssets.tap(
                                    {
                                        name: 'ReplaceGlobalSelfPlugin',
                                        stage: webpack.Compilation.PROCESS_ASSETS_STAGE_OPTIMIZE_INLINE
                                    },
                                    (assets) => {
                                        for (const [name, asset] of Object.entries(assets)) {
                                            if (name.endsWith('.js')) {
                                                const updated = asset.source().toString().replace(/\bself\b/g, 'this');
                                                compilation.updateAsset(name, new webpack.sources.RawSource(updated));
                                            }
                                        }
                                    }
                                );
                            });
                        }
                    }
                ]
            });

            const stats = await new Promise((resolve, reject) => {
                compiler.run((err, res) => {
                    compiler.close(() => {
                        if (err) {
                            reject(err);
                        } else {
                            resolve(res);
                        }
                    });
                });
            });

            assert.strictEqual(
                stats.hasErrors(),
                false,
                stats.toJson({ errors: true }).errors.map((e) => e.message).join('\n')
            );

            const bundleSource = fs.readFileSync(path.join(outDir, outFile), 'utf8');
            const sandbox = {
                Java: { type: (className) => ({ className }) },
                Packages: {},
                request: { getHttpMethod: () => 'GET' },
                httpMethod: 'GET'
            };
            vm.createContext(sandbox);
            vm.runInContext(bundleSource, sandbox);

            assert.strictEqual(typeof sandbox.scriptConfig, 'undefined');
            assert.strictEqual(typeof sandbox.responseBody, 'undefined');
            assert.strictEqual(typeof sandbox.javaType, 'function');
            assert.deepStrictEqual(sandbox.javaType('java.util.HashMap'), { className: 'java.util.HashMap' });

            for (const fn of [
                'deployConfig',
                'deployForm',
                'deployReport',
                'deployScreen',
                'deployScript',
                'runDeployScript',
                'adminStatus',
                'applyDbConfig',
                'setAdminMode',
                'listConfigObjects',
                'extractConfigObject'
            ]) {
                assert.strictEqual(typeof sandbox.ConsumerLibrary[fn], 'function', 'Expected ConsumerLibrary.' + fn + ' to be a function');
            }
        } finally {
            fs.rmSync(workDir, { recursive: true, force: true });
        }
    });
});
