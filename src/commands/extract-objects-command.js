// @ts-nocheck
/* eslint-disable indent */

import * as fs from 'fs';
import * as path from 'path';

import { window, env, Uri, workspace, commands } from 'vscode';
import Logger from '../logger';
import { CONFIGURATION_TYPES, fetchConfiguration, mergeConfiguration } from '../core/extract/extract-configuration.js';
import { parsePresentation } from '../core/extract/presentation-diff.js';
import vscodeUi from '../vscode-ui.js';

const LOG_SOURCE = 'ExtractObjectsCommand';

export default async function extractObjectCommand(client) {
    Logger.info('Extract Maximo JSON command requested.', LOG_SOURCE);
    const quickPick = window.createQuickPick();
    quickPick.step = 1;
    quickPick.totalSteps = 2;
    quickPick.title = 'Step 1: Select the type to extract';
    quickPick.placeholder = 'Select the type to extract';

    quickPick.items = CONFIGURATION_TYPES.map((type) => ({ ...type }));

    quickPick.onDidAccept(async () => {
        const selection = quickPick.selectedItems[0];
        if (!selection) {
            Logger.info('Extract Maximo JSON command cancelled without selecting a type.', LOG_SOURCE);
            return;
        }
        Logger.info(`Selected ${selection.label} for JSON extraction.`, LOG_SOURCE);

        let selectedObjects = await displayObjectList(client, selection);

        if (typeof selectedObjects !== 'undefined' && Array.isArray(selectedObjects) && selectedObjects.length > 0) {
            let baselinePath;
            if (selection.baseline) {
                baselinePath = await selectBaseline(selectedObjects[0].label);
                if (!baselinePath) {
                    Logger.info(`Extract ${selection.label} command cancelled without selecting a baseline.`, LOG_SOURCE);
                    return;
                }
            }
            const selectedLabels = selectedObjects.map((obj) => obj.label).join(', ');
            Logger.info(`Extracting ${selectedObjects.length} ${selection.label.toLowerCase()} item(s): ${selectedLabels}.`, LOG_SOURCE);
            let results, cancelled;
            try {
                const baseline = baselinePath ? await parsePresentation(fs.readFileSync(baselinePath, 'utf8')) : undefined;
                ({ results, cancelled } = await fetchConfiguration(client, vscodeUi, selection, selectedObjects, baseline));
            } catch (error) {
                Logger.error(`Error extracting ${selection.label.toLowerCase()}.`, error, LOG_SOURCE);
                window.showErrorMessage(`Error extracting ${selection.label.toLowerCase()}:\n${error.message}`, { modal: true });
                return;
            }

            if (!cancelled && results.length > 0) {
                Logger.info(`Extracted ${results.length} ${selection.label.toLowerCase()} item(s).`, LOG_SOURCE);
                const editor = window.activeTextEditor;

                if (editor) {
                    const document = await editor.document;
                    const documentPath = document.fileName;
                    const folderPath = path.dirname(documentPath);
                    const ext = path.extname(documentPath).toLowerCase();
                    const baseName = path.basename(documentPath, ext);

                    let jsonPath;
                    if (ext === '.json') {
                        jsonPath = documentPath;
                    } else if (ext === '.js' || ext === '.py' || ext === '.jy') {
                        jsonPath = path.join(folderPath, baseName + '.json');
                    }

                    if (jsonPath) {
                        const merged = mergeConfiguration(fs.existsSync(jsonPath) ? fs.readFileSync(jsonPath, 'utf8') : '', selection, results);
                        if (merged === null) {
                            Logger.info(`${jsonPath} is not a configuration file, copied extracted ${selection.label} to the clipboard.`, LOG_SOURCE);
                            copyToClipboard(results, `Copied extracted ${selection.label} to the clipboard.`);
                            return;
                        }
                        fs.writeFileSync(jsonPath, merged, 'utf8');

                        // Close any existing editor for this file
                        const openEditors = window.visibleTextEditors;
                        for (const editor of openEditors) {
                            if (editor.document.fileName === jsonPath) {
                                await window.showTextDocument(editor.document);
                                await commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
                                break;
                            }
                        }

                        // Open the file fresh from disk
                        const uri = Uri.file(jsonPath);

                        workspace.openTextDocument(uri).then((doc) => {
                            window.showTextDocument(doc, { preview: false, preserveFocus: false }).then(() => {
                                const editor = window.activeTextEditor;
                                if (editor) {
                                    commands.executeCommand('editor.action.formatDocument').then(() => {
                                        editor.document.save();
                                    });
                                }
                            });
                        });
                    } else {
                        Logger.info(`Copied extracted ${selection.label} to the clipboard.`, LOG_SOURCE);
                        copyToClipboard(results, `Copied extracted ${selection.label} to the clipboard.`);
                    }
                } else {
                    Logger.info(`Copied extracted ${selection.label} to the clipboard.`, LOG_SOURCE);
                    copyToClipboard(results, `Copied extracted ${selection.label} to the clipboard.`);
                }
            } else if (cancelled) {
                Logger.info(`Extract ${selection.label} command was cancelled.`, LOG_SOURCE);
            } else {
                Logger.info(`No ${selection.label.toLowerCase()} were extracted.`, LOG_SOURCE);
                window.showInformationMessage(`No ${selection.label.toLowerCase()} were extracted.`);
            }
        } else {
            Logger.info(`Extract ${selection.label} command cancelled without selecting objects.`, LOG_SOURCE);
        }
    });

    quickPick.show();
}

async function copyToClipboard(text, message) {
    // `text` may be an actual object/array (as passed from the extract flow) or a
    // string that may or may not contain JSON. Normalize to the string we want on
    // the clipboard before writing.
    let clipboardText;
    const value = typeof text === 'string' ? tryParseJson(text) : text;

    if (value !== null && typeof value === 'object') {
        if (Array.isArray(value)) {
            // Strip the outer array brackets so the entries can be pasted into an
            // existing JSON array.
            clipboardText = JSON.stringify(value, null, 4).slice(1, -1);
        } else {
            clipboardText = JSON.stringify(value, null, 4);
        }
    } else {
        clipboardText = String(text);
    }

    await env.clipboard.writeText(clipboardText);

    if (message) {
        window.showInformationMessage(message, { modal: true });
    }
}

function tryParseJson(text) {
    try {
        return JSON.parse(text);
    } catch (e) {
        return text;
    }
}

/**
 * STEP 3 of a baseline type: the screen definition XML to compare with, the workspace file named
 * after the application first.
 */
async function selectBaseline(app) {
    const expected = app.toLowerCase() + '.xml';
    const files = (await workspace.findFiles('**/*.xml', '**/node_modules/**'))
        .map((uri) => ({ label: workspace.asRelativePath(uri), path: uri.fsPath, first: path.basename(uri.fsPath).toLowerCase() === expected }))
        .sort((a, b) => b.first - a.first || a.label.localeCompare(b.label));
    const browse = { label: 'Browse\u2026' };
    const picked = files.length > 0 ? await window.showQuickPick([...files, browse], { title: `Step 3: Select the baseline screen definition of ${app}` }) : browse;
    if (picked !== browse) {
        return picked?.path;
    }
    const uris = await window.showOpenDialog({ canSelectMany: false, filters: { 'Screen Definition': ['xml'] }, title: `Select the baseline screen definition of ${app}` });
    return uris?.[0]?.fsPath;
}

/**
 * STEP 2: The quick pick of records with a loading indicator, a single record for a baseline type.
 */
async function displayObjectList(client, type) {
    const label = type.label;
    const quickPick = window.createQuickPick();
    quickPick.step = 2;
    quickPick.totalSteps = type.baseline ? 3 : 2;
    quickPick.canSelectMany = !type.baseline;
    quickPick.title = `Step 2: Select ${label.toLowerCase()} from the list`;
    quickPick.matchOnDescription = true;

    // --- Show loading state ---
    quickPick.placeholder = `Getting ${label.toLowerCase()}\u2026`;
    quickPick.busy = true;
    quickPick.show();

    const objects = await client.getObjectList(type.group);

    if (objects != null && Array.isArray(objects)) {
        var items = objects.map((obj) => {
            return {
                label: obj.label,
                description: obj.description,
                id: obj.id,
            };
        });

        items.sort((a, b) => a.label.localeCompare(b.label));

        quickPick.items = items;
    }
    quickPick.placeholder = type.baseline ? 'Select one' : `Select all ${label.toLowerCase()}`;
    quickPick.busy = false;

    // --- Wait for user interaction (selection or cancellation) ---
    return new Promise((resolve) => {
        quickPick.onDidAccept(() => {
            resolve([...quickPick.selectedItems]);
            quickPick.dispose();
        });
        quickPick.onDidHide(() => {
            // Resolve with `undefined` if the user cancelled the picker.
            // The `onDidAccept` handler will have already resolved the promise
            // if the user confirmed their selection.
            resolve(undefined);
            quickPick.dispose();
        });
    });
}
