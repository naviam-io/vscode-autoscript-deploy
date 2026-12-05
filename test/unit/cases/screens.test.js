import { describe, it } from 'node:test';
import assert from 'node:assert';
import { loadLibrary, loadScriptFunctions } from '../harness.js';

describe('screens in NAVIAM.AUTOSCRIPT.LIBRARY', () => {
    it('scTemplateExists checks sctemplateid = :1, returns !isEmpty(), returns false on blank id, and closes set', () => {
        for (const [empty, expected] of [
            [false, true],
            [true, false]
        ]) {
            const seen = [];
            let closed = false;
            const set = {
                setWhere: (w) => seen.push(w),
                isEmpty: () => empty,
                cleanup: () => {},
                close: () => {
                    closed = true;
                }
            };
            function SqlFormat(expr) {
                this.expr = expr;
                this.bound = [];
                this.setObject = (idx, obj, attr, val) => this.bound.push([idx, obj, attr, val]);
                this.format = () => this.expr + ':' + JSON.stringify(this.bound);
            }
            const { scTemplateExists } = loadScriptFunctions(
                'resources/naviam.autoscript.library.js',
                ['util_close', 'currentUserInfo', 'withMboSet', 'scTemplateExists'],
                {
                    Java: {
                        type: (name) => {
                            if (name === 'psdi.server.MXServer') {
                                return {
                                    getMXServer: () => ({
                                        getSystemUserInfo: () => ({}),
                                        getMboSet: (obj) => {
                                            seen.push(obj);
                                            return set;
                                        }
                                    })
                                };
                            }
                            if (name === 'psdi.mbo.SqlFormat') return SqlFormat;
                            return function () {};
                        }
                    },
                    userInfo: {}
                }
            );

            assert.strictEqual(scTemplateExists(''), false);
            assert.strictEqual(scTemplateExists(null), false);
            assert.strictEqual(seen.length, 0);

            assert.strictEqual(scTemplateExists('SCTPL01'), expected);
            assert.strictEqual(seen[0], 'SCTEMPLATE');
            assert.strictEqual(seen[1], 'sctemplateid = :1:[[1,"SCTEMPLATE","SCTEMPLATEID","SCTPL01"]]');
            assert.strictEqual(closed, true);
        }
    });

    it('listScreens batches MAXAPPS descriptions in one MboSet query instead of N+1 queries', () => {
        const openedSets = [];
        const closedSets = [];
        const makeIterSet = (tag, rows) => {
            let idx = -1;
            return {
                moveFirst: () => {
                    idx = 0;
                    return rows[0] || null;
                },
                moveNext: () => {
                    idx += 1;
                    return rows[idx] || null;
                },
                cleanup: () => {},
                close: () => closedSets.push(tag)
            };
        };

        const appsSet = makeIterSet('MAXAPPS', [
            { getString: (f) => (f === 'APP' ? 'WOTRACK' : 'Work Order Tracking') },
            { getString: (f) => (f === 'APP' ? 'ASSET' : 'Assets') }
        ]);
        const presSet = makeIterSet('MAXPRESENTATION', [
            { getString: () => 'WOTRACK' },
            { getString: () => 'REPLIBRARY' },
            { getString: () => 'ASSET' }
        ]);

        const { listScreens } = loadLibrary({
            Java: {
                type: (name) => {
                    if (name === 'psdi.server.MXServer') {
                        return {
                            getMXServer: () => ({
                                getSystemUserInfo: () => ({}),
                                getMboSet: (obj) => {
                                    openedSets.push(obj);
                                    if (obj === 'MAXAPPS') return appsSet;
                                    if (obj === 'MAXPRESENTATION') return presSet;
                                    throw new Error('Unexpected MboSet: ' + obj);
                                }
                            })
                        };
                    }
                    return function () {};
                }
            },
            userInfo: {}
        });

        const screens = listScreens();
        assert.deepStrictEqual(screens, [
            { label: 'WOTRACK', description: 'Work Order Tracking' },
            { label: 'REPLIBRARY', description: '' },
            { label: 'ASSET', description: 'Assets' }
        ]);
        assert.deepStrictEqual(openedSets.sort(), ['MAXAPPS', 'MAXPRESENTATION']);
        assert.deepStrictEqual(closedSets.sort(), ['MAXAPPS', 'MAXPRESENTATION']);
    });

    it('extractScreen throws screen_not_found when no MAXPRESENTATION exists', () => {
        function SqlFormat(expr) {
            this.expr = expr;
            this.setObject = () => {};
            this.format = () => this.expr;
        }
        const { extractScreen } = loadLibrary({
            Java: {
                type: (name) => {
                    if (name === 'psdi.server.MXServer') {
                        return {
                            getMXServer: () => ({
                                getSystemUserInfo: () => ({}),
                                getMboSet: () => ({
                                    setWhere: () => {},
                                    isEmpty: () => true,
                                    cleanup: () => {},
                                    close: () => {}
                                })
                            })
                        };
                    }
                    if (name === 'psdi.mbo.SqlFormat') return SqlFormat;
                    return function () {};
                }
            },
            userInfo: {}
        });

        assert.throws(
            () => extractScreen('NO_SUCH_APP'),
            (err) => err && err.reason === 'screen_not_found'
        );
    });

    it('deployScreen honors createOnly when presentation exists and strips <metadata> before writing', () => {
        function SqlFormat(expr) {
            this.expr = expr;
            this.setObject = () => {};
            this.format = () => this.expr;
        }
        function makeElem(tag, attrs = {}, children = []) {
            return {
                tag,
                attrs: { ...attrs },
                children: [...children],
                getName: () => tag,
                getAttributeValue: (k) => (Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null),
                getChild: (name) => children.find((c) => c.tag === name) || null,
                getChildren: (name) => (name ? children.filter((c) => c.tag === name) : children),
                removeChild: (name) => {
                    const i = children.findIndex((c) => c.tag === name);
                    if (i >= 0) children.splice(i, 1);
                }
            };
        }

        let presentationEmpty = false;
        let savedPresentationXml = null;
        let ctrlGroupDeleted = false;
        const rootWithMeta = () =>
            makeElem('presentation', { id: 'TESTACTION' }, [makeElem('metadata', {}, [])]);

        const jdomStub = {
            'org.jdom2.Element': function (name) {
                return makeElem(name);
            },
            'org.jdom2.input.SAXBuilder': function () {
                this.build = () => ({
                    getRootElement: rootWithMeta
                });
            },
            'org.jdom2.output.Format': { getPrettyFormat: () => ({}) },
            'org.jdom2.output.XMLOutputter': function () {
                this.outputString = (doc) => {
                    const root = doc.getRootElement();
                    return `<presentation id="${root.getAttributeValue('id')}" hasMeta="${Boolean(root.getChild('metadata'))}"/>`;
                };
            },
            'java.io.StringReader': function (s) {
                this.s = s;
            }
        };

        let activeDoc = null;
        jdomStub['org.jdom2.input.SAXBuilder'] = function () {
            this.build = () => {
                const r = rootWithMeta();
                activeDoc = { getRootElement: () => r };
                return activeDoc;
            };
        };

        const { deployScreen } = loadLibrary({
            Java: {
                type: (name) => {
                    if (jdomStub[name]) return jdomStub[name];
                    if (name === 'psdi.mbo.SqlFormat') return SqlFormat;
                    if (name === 'psdi.webclient.system.controller.PresentationParser') {
                        const err = new Error('no parser in unit test');
                        throw err;
                    }
                    if (name === 'psdi.server.MXServer') {
                        return {
                            getMXServer: () => ({
                                getSystemUserInfo: () => ({}),
                                reloadMaximoCache: () => {},
                                getMboSet: (obj) => {
                                    if (obj === 'MAXPRESENTATION') {
                                        return {
                                            setWhere: () => {},
                                            isEmpty: () => presentationEmpty,
                                            moveFirst: () =>
                                                presentationEmpty
                                                    ? null
                                                    : {
                                                        setValue: (_f, v) => {
                                                            savedPresentationXml = v;
                                                        }
                                                    },
                                            save: () => {},
                                            cleanup: () => {},
                                            close: () => {}
                                        };
                                    }
                                    if (obj === 'CTRLGROUP') {
                                        const ctrlGroup = {
                                            getString: () => 'READ',
                                            delete: () => {
                                                ctrlGroupDeleted = true;
                                            }
                                        };
                                        let index = -1;
                                        return {
                                            setWhere: () => {},
                                            setOrderBy: () => {},
                                            moveFirst: () => ((index = 0), ctrlGroup),
                                            moveNext: () => (++index === 0 ? ctrlGroup : null),
                                            save: () => {},
                                            cleanup: () => {},
                                            close: () => {}
                                        };
                                    }
                                    throw new Error('Unexpected MboSet: ' + obj);
                                }
                            })
                        };
                    }
                    return function () {};
                }
            },
            userInfo: {}
        });

        assert.deepStrictEqual(deployScreen('<presentation id="TESTACTION"><metadata/></presentation>', true), {
            outcome: 'skipped'
        });
        assert.strictEqual(savedPresentationXml, null);

        assert.deepStrictEqual(deployScreen('<presentation id="TESTACTION"><metadata/></presentation>', false), {
            outcome: 'updated',
            warnings: ['The <metadata> element is deprecated, declare conditionalProperties on the signature options of application TESTACTION instead.']
        });
        assert.strictEqual(ctrlGroupDeleted, true);
        assert.strictEqual(savedPresentationXml, '<presentation id="TESTACTION" hasMeta="false"/>');
    });
});
