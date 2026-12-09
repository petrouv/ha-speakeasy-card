// The play sites of the bundle's sources, for the PLAY_CALLS check in scripts/build.py (see there).
//
// Reads a JSON object {name: code} on stdin and writes {name: [[method, site, line], ...]}. Each source is parsed
// with acorn (vendor/acorn.mjs, pinned in vendor/vendor.json), so comments, strings, templates and regular
// expressions are told apart the way the browser tells them apart. A source that does not parse is an error:
// `name:line:column: message` on stderr, exit status 1.
//
// A site is:
// - a member named `play`: `video.play`, `video?.play`, `video['play']`, `super.play`, `this.#play` (HlsPlayer's
//   play callback), a reference as well as a call;
// - `play` taken out by destructuring: `const {play} = video`, a parameter `{play}`;
// - a computed name (it may be 'play') that is called or taken out: `video[name]()`, `video[name].call(video)`,
//   `(0, video[name])()`, `Reflect.apply(video[name], video, [])`, `const {[name]: start} = video`;
// - `autoplay`: a name, or a word in a string, template or regular expression in any letter case
//   (`setAttribute('autoplay', '')`, `<video AutoPlay>`: HTML attribute names ignore case); not the private field
//   #autoplay;
// - `.play(` in a string or template: code run from markup (`onloadeddata="this.play()"`).
// Each by the member of the outermost class it is in (`name`, `#name`; `<top level>` outside a class body) and the
// line of its `play` / `autoplay`.
// Not seen: a computed member stored or passed on first and called later (`const start = video[name]; start()`).
// That needs data flow, and counting every such read would list the sources' many plain lookups (`STRINGS[lang]`,
// `this.config.streams[index]`) as sites.
import {readFileSync} from 'node:fs';
import {parse} from '../vendor/acorn.mjs';

// in strings: `autoplay` in any case (markup, setAttribute()), `.play(` as code calls it (markup's handlers)
const STRING_SITES = [[/(?<![\w$#])autoplay\b/gi, 'autoplay'], [/\.\s*play\s*\(/g, '.play']];

/** The string a key or property always names (an identifier, a string, a template without `${}`), else null. */
function constName(node, computed) {
    if (!computed && (node.type === 'Identifier' || node.type === 'PrivateIdentifier')) {
        return node.type === 'PrivateIdentifier' ? '#' + node.name : node.name;
    }
    if (node.type === 'Literal' && typeof node.value === 'string') return node.value;
    if (node.type === 'TemplateLiteral' && node.expressions.length === 0) return node.quasis[0].value.cooked;
    return null;
}

/** `this.video`, `video?`, `HTMLMediaElement.prototype`; '' for anything else (a call, a computed member). */
function objectName(node) {
    if (node.type === 'ThisExpression') return 'this';
    if (node.type === 'Super') return 'super';
    if (node.type === 'Identifier') return node.name;
    if (node.type === 'ChainExpression') return objectName(node.expression);
    if (node.type === 'MemberExpression' && !node.computed && node.property.type === 'Identifier') {
        const object = objectName(node.object);
        return object && object + (node.optional ? '?.' : '.') + node.property.name;
    }
    return '';
}

/** The member of the outermost class among the ancestors: its name, `#name`; `<top level>` outside a class body. */
function methodOf(ancestors) {
    for (const node of ancestors) {
        if (node.type === 'MethodDefinition' || node.type === 'PropertyDefinition') {
            return constName(node.key, node.computed) ?? '[computed]';
        }
        if (node.type === 'StaticBlock') return 'static';
    }
    return '<top level>';
}

/**
 * Whether `node` (a member; `ancestors` ends with its parent) is called: `x[k]()`, `x[k]?.()`, `x[k]\`\``,
 * `x[k].call(...)` / `.apply` / `.bind`, `Reflect.apply(x[k], ...)`, also as the value of an expression around it
 * (`(0, x[k])()`, `(c ? x[k] : f)()`, `(x[k] || f)()`).
 */
function isCalled(node, ancestors) {
    let i = ancestors.length - 1;
    for (; i > 0; i--) {
        const parent = ancestors[i];
        const passesOn = parent.type === 'ChainExpression' || parent.type === 'LogicalExpression'
            || parent.type === 'SequenceExpression' && parent.expressions.at(-1) === node
            || parent.type === 'ConditionalExpression' && parent.test !== node;
        if (!passesOn) break;
        node = parent;
    }
    const parent = ancestors[i];
    if (parent.type === 'CallExpression') {
        return parent.callee === node || parent.arguments[0] === node && objectName(parent.callee) === 'Reflect.apply';
    }
    if (parent.type === 'TaggedTemplateExpression') return parent.tag === node;
    return parent.type === 'MemberExpression' && parent.object === node && !parent.computed
        && ['call', 'apply', 'bind'].includes(parent.property.name);
}

/** [[method, site, line], ...] of one source. */
function playSites(code) {
    const ast = parse(code, {ecmaVersion: 'latest', sourceType: 'module'});
    const lineStarts = [0];
    for (let i = code.indexOf('\n'); i >= 0; i = code.indexOf('\n', i + 1)) lineStarts.push(i + 1);
    const lineOf = offset => {
        let lo = 0;
        let hi = lineStarts.length - 1;
        while (lo < hi) {
            const mid = (lo + hi + 1) >> 1;
            if (lineStarts[mid] <= offset) lo = mid;
            else hi = mid - 1;
        }
        return lo + 1;
    };
    const sites = [];
    const ancestors = [];
    const seen = new Set();   // a shorthand property's key and value are one name in the source
    const add = (site, offset) => {
        if (seen.has(offset)) return;
        seen.add(offset);
        sites.push([methodOf(ancestors), site, lineOf(offset)]);
    };

    const visit = node => {
        const parent = ancestors[ancestors.length - 1];
        switch (node.type) {
            case 'MemberExpression': {
                const name = constName(node.property, node.computed);
                const dot = node.optional ? '?.' : '.';
                if (name === 'play' || name === '#play') {
                    add(objectName(node.object) + dot + name, node.property.start);
                } else if (node.computed && name === null && isCalled(node, ancestors)) {
                    add(objectName(node.object) + '[]', node.property.start);
                }
                break;
            }
            case 'ObjectPattern':
                for (const prop of node.properties) {
                    if (prop.type !== 'Property') continue;
                    // `play`, or a computed name that may be 'play'
                    const name = constName(prop.key, prop.computed);
                    if (name !== 'play' && !(prop.computed && name === null)) continue;
                    const source = parent.type === 'VariableDeclarator' ? parent.init
                        : parent.type === 'AssignmentExpression' ? parent.right : null;
                    add((source ? objectName(source) : '') + (name === 'play' ? '.play' : '[]'), prop.key.start);
                }
                break;
            case 'Identifier':
                if (node.name === 'autoplay') add('autoplay', node.start);
                break;
            case 'Literal':
            case 'TemplateElement': {
                if (node.type === 'Literal' && typeof node.value !== 'string' && !node.regex) break;
                for (const [pattern, site] of STRING_SITES) {
                    for (const match of code.slice(node.start, node.end).matchAll(pattern)) {
                        add(site, node.start + match.index);
                    }
                }
                break;
            }
        }
        ancestors.push(node);
        for (const value of Object.values(node)) {
            for (const child of Array.isArray(value) ? value : [value]) {
                if (child && typeof child.type === 'string') visit(child);
            }
        }
        ancestors.pop();
    };
    visit(ast);
    return sites.sort((a, b) => a[2] - b[2]);
}

const sources = JSON.parse(readFileSync(0, 'utf8'));
const result = {};
for (const [name, code] of Object.entries(sources)) {
    try {
        result[name] = playSites(code);
    } catch (e) {
        if (!(e instanceof SyntaxError) || !e.loc) throw e;
        // acorn ends its message with `(line:column)`, the column counted from 0
        const message = e.message.replace(/ \(\d+:\d+\)$/, '');
        process.stderr.write(`${name}:${e.loc.line}:${e.loc.column + 1}: ${message}\n`);
        process.exit(1);
    }
}
process.stdout.write(JSON.stringify(result));
