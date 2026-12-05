/*
 * Generates the presentation changes that turn a baseline screen definition into the current one.
 * See docs/flows/extract.md.
 */
import { parseStringPromise } from 'xml2js';

/**
 * Parses screen definition XML into { name, attributes, children, parent } nodes, without the
 * deprecated <metadata> element.
 *
 * @param {string} xml
 */
export async function parsePresentation(xml) {
    const parsed = await parseStringPromise(xml, { explicitChildren: true, preserveChildrenOrder: true, explicitRoot: true });
    const toNode = (name, value, parent) => {
        const node = { name, attributes: { ...(value.$ || {}) }, children: [], parent };
        (value.$$ || []).forEach((child) => node.children.push(toNode(child['#name'], child, node)));
        return node;
    };
    const name = Object.keys(parsed || {})[0];
    if (!name) {
        throw new Error('The screen definition is empty.');
    }
    const root = toNode(name, parsed[name], null);
    root.children = root.children.filter((child) => child.name !== 'metadata');
    return root;
}

/**
 * The ordered add, move, modify and remove changes that turn baseline into current. Both are parsed
 * by parsePresentation and every element must have a unique id.
 */
export function diffPresentation(baseline, current) {
    if (baseline.name !== current.name || baseline.attributes.id !== current.attributes.id) {
        throw new Error(`The baseline is the ${baseline.name} ${baseline.attributes.id}, not the ${current.name} ${current.attributes.id}.`);
    }
    const a = index(baseline, 'baseline');
    const b = index(current, 'current screen definition');
    const changes = [];

    // An id that changes element is removed first, so adding the new element does not collide with it.
    const removed = new Set();
    for (const [id, node] of a) {
        if (b.has(id) && b.get(id).name !== node.name && !removed.has(node.parent)) {
            changes.push({ remove: reference(node) });
        }
        if (removed.has(node.parent) || (b.has(id) && b.get(id).name !== node.name)) {
            removed.add(node);
        }
    }
    const matched = (id) => a.has(id) && b.has(id) && !removed.has(a.get(id));

    // Matched children that keep their parent and their order relative to each other stay in place.
    const stationary = new Set([current.attributes.id]);
    const keptChildren = (parent, other) =>
        parent.children.map((child) => child.attributes.id).filter((id) => matched(id) && other.get(id).parent.attributes.id === parent.attributes.id);
    for (const [id, node] of b) {
        if (matched(id)) {
            commonSubsequence(keptChildren(a.get(id), b), keptChildren(node, a)).forEach((kept) => stationary.add(kept));
        }
    }

    modify(baseline, current, changes);
    const hasMatched = (node) => node.children.some((child) => matched(child.attributes.id) || hasMatched(child));
    (function place(parent) {
        const first = parent.children.find((child) => stationary.has(child.attributes.id));
        parent.children.forEach((child, i) => {
            const id = child.attributes.id;
            if (!stationary.has(id)) {
                const at = i > 0 ? { after: reference(parent.children[i - 1]) } : first ? { before: reference(first) } : { into: reference(parent) };
                if (matched(id)) {
                    changes.push({ move: reference(child), ...at });
                } else {
                    const whole = !hasMatched(child);
                    changes.push({ add: definition(child, whole), ...at });
                    if (whole) {
                        return;
                    }
                }
            }
            if (matched(id)) {
                modify(a.get(id), child, changes);
            }
            place(child);
        });
    })(current);

    (function removeLeftovers(parent) {
        parent.children.forEach((child) => {
            if (matched(child.attributes.id)) {
                removeLeftovers(child);
            } else if (!removed.has(child)) {
                changes.push({ remove: reference(child) });
            }
        });
    })(baseline);

    return changes;
}

function index(root, label) {
    const ids = new Map();
    (function visit(node) {
        const id = node.attributes.id;
        if (!id) {
            throw new Error(`A ${node.name} element in the ${label} has no id.`);
        }
        if (ids.has(id)) {
            throw new Error(`The id ${id} is not unique in the ${label}.`);
        }
        ids.set(id, node);
        node.children.forEach(visit);
    })(root);
    return ids;
}

function reference(node) {
    return { name: node.name, id: node.attributes.id };
}

function definition(node, whole) {
    const children = whole && node.children.length > 0 ? { children: node.children.map((child) => definition(child, true)) } : {};
    return { name: node.name, id: node.attributes.id, ...node.attributes, ...children };
}

function modify(from, to, changes) {
    const set = {};
    Object.keys(to.attributes)
        .filter((key) => from.attributes[key] !== to.attributes[key])
        .forEach((key) => (set[key] = to.attributes[key]));
    const unset = Object.keys(from.attributes).filter((key) => !(key in to.attributes));
    if (Object.keys(set).length > 0 || unset.length > 0) {
        changes.push({ modify: reference(to), ...(Object.keys(set).length > 0 ? { set } : {}), ...(unset.length > 0 ? { unset } : {}) });
    }
}

/** The ids of the longest common subsequence of two id lists. */
function commonSubsequence(x, y) {
    const lengths = Array.from({ length: x.length + 1 }, () => new Array(y.length + 1).fill(0));
    for (let i = x.length - 1; i >= 0; i--) {
        for (let j = y.length - 1; j >= 0; j--) {
            lengths[i][j] = x[i] === y[j] ? lengths[i + 1][j + 1] + 1 : Math.max(lengths[i + 1][j], lengths[i][j + 1]);
        }
    }
    const common = [];
    for (let i = 0, j = 0; i < x.length && j < y.length; ) {
        if (x[i] === y[j]) {
            common.push(x[i]);
            i++;
            j++;
        } else if (lengths[i + 1][j] >= lengths[i][j + 1]) {
            i++;
        } else {
            j++;
        }
    }
    return common;
}
