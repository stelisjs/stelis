import { defineRule } from "vite-plus/lint/plugins";

const FLAGS = new Set(["isInFlight", "isIdle"]);
const ITERATORS = new Set([
  "map",
  "flatMap",
  "forEach",
  "filter",
  "some",
  "every",
  "find",
]);
const LOOPS = new Set([
  "ForStatement",
  "ForOfStatement",
  "ForInStatement",
  "WhileStatement",
  "DoWhileStatement",
]);

function isUseCommands(init) {
  if (!init || init.type !== "CallExpression") {
    return false;
  }
  const { callee } = init;
  if (callee.type === "Identifier") {
    return callee.name === "useCommands";
  }
  return (
    callee.type === "MemberExpression" &&
    !callee.computed &&
    callee.property.type === "Identifier" &&
    callee.property.name === "useCommands"
  );
}

export default defineRule({
  meta: {
    type: "problem",
    messages: {
      looped:
        "`{{name}}.{{flag}}` is one flag for every `{{name}}` call this component makes, and it is read inside a loop, so each item shows every other item's spinner. Render each item with its own component and read the flag there.",
      multipleCalls:
        "`{{name}}.{{flag}}` is one flag for every `{{name}}` call this component makes, and the component calls `{{name}}` from {{count}} places, so each shows the others' spinner. Give each call its own component.",
      neverCalled:
        "`{{name}}.{{flag}}` reflects only the calls this component makes, and it never calls `{{name}}`, so the flag is always idle.",
    },
    schema: [],
  },
  create(context) {
    const functions = [];
    let depth = 0;

    const enterFunction = (node) =>
      functions.push({ node, depth, commands: new Map() });
    const exitFunction = () => {
      const { commands } = functions.pop();
      for (const [name, { reads, calls }] of commands) {
        if (reads.length === 0) {
          continue;
        }
        const [first] = reads;
        const data = { name, flag: first.flag, count: String(calls.length) };
        if (
          reads.some((read) => read.looped) ||
          calls.some((call) => call.looped)
        ) {
          context.report({ node: first.node, messageId: "looped", data });
        } else if (calls.length === 0) {
          context.report({ node: first.node, messageId: "neverCalled", data });
        } else if (calls.length > 1) {
          context.report({
            node: first.node,
            messageId: "multipleCalls",
            data,
          });
        }
      }
    };
    const owner = (name) => {
      for (let i = functions.length - 1; i >= 0; i--) {
        const command = functions[i].commands.get(name);
        if (command) {
          return { command, looped: depth > functions[i].depth };
        }
      }
      return undefined;
    };
    const iterates = (node) =>
      node.callee.type === "MemberExpression" &&
      !node.callee.computed &&
      node.callee.property.type === "Identifier" &&
      ITERATORS.has(node.callee.property.name);

    const listeners = {
      FunctionDeclaration: enterFunction,
      "FunctionDeclaration:exit": exitFunction,
      FunctionExpression: enterFunction,
      "FunctionExpression:exit": exitFunction,
      ArrowFunctionExpression: enterFunction,
      "ArrowFunctionExpression:exit": exitFunction,
      VariableDeclarator(node) {
        if (!isUseCommands(node.init) || node.id.type !== "ObjectPattern") {
          return;
        }
        const current = functions.at(-1);
        if (!current) {
          return;
        }
        for (const property of node.id.properties) {
          if (
            property.type !== "Property" ||
            property.value.type !== "Identifier"
          ) {
            continue;
          }
          current.commands.set(property.value.name, { reads: [], calls: [] });
        }
      },
      CallExpression(node) {
        if (iterates(node)) {
          depth++;
        }
        if (node.callee.type !== "Identifier") {
          return;
        }
        const found = owner(node.callee.name);
        if (found) {
          found.command.calls.push({ node, looped: found.looped });
        }
      },
      "CallExpression:exit"(node) {
        if (iterates(node)) {
          depth--;
        }
      },
      MemberExpression(node) {
        if (node.object.type !== "Identifier" || node.computed) {
          return;
        }
        if (
          node.property.type !== "Identifier" ||
          !FLAGS.has(node.property.name)
        ) {
          return;
        }
        const found = owner(node.object.name);
        if (found) {
          found.command.reads.push({
            node,
            flag: node.property.name,
            looped: found.looped,
          });
        }
      },
      JSXExpressionContainer(node) {
        if (node.expression.type !== "Identifier") {
          return;
        }
        const found = owner(node.expression.name);
        if (found) {
          found.command.calls.push({ node, looped: found.looped });
        }
      },
    };
    for (const type of LOOPS) {
      listeners[type] = () => depth++;
      listeners[`${type}:exit`] = () => depth--;
    }
    return listeners;
  },
});
