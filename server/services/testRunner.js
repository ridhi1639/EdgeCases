import { executeCode, normalizeLanguage } from './compiler.js';
import { loadProblemWithTests, PROBLEM_SIGNATURES } from './problemLoader.js';

const RESULT_MARKER = '__EC_RESULT__';

function isStandaloneProgram(language, code) {
  switch (language) {
    case 'python':
      return /\bif\s+__name__\s*==\s*['"]__main__['"]/.test(code) || /\bsys\.stdin\b/.test(code);
    case 'javascript':
      return /\bprocess\.stdin\b/.test(code) || /\bfs\.readFileSync\s*\(\s*0\b/.test(code);
    case 'cpp':
      return /\bint\s+main\s*\(/.test(code);
    case 'java':
      return /\bpublic\s+static\s+void\s+main\s*\(/.test(code);
    default:
      return false;
  }
}

function escapeCppString(str) {
  return JSON.stringify(String(str));
}

function escapeJavaString(str) {
  return JSON.stringify(String(str));
}

function buildPythonHarness(signature, userCode, inputArgs) {
  const fnName = signature.functionName;
  const paramTypes = signature.params.map((p) => p.type);
  const returnType = signature.returns;

  const helpers = `
import sys, json
from collections import deque

class ListNode:
    def __init__(self, val=0, next=None):
        self.val = val
        self.next = next

class TreeNode:
    def __init__(self, val=0, left=None, right=None):
        self.val = val
        self.left = left
        self.right = right

def _ec_to_list_node(arr):
    dummy = ListNode(0)
    cur = dummy
    for v in (arr or []):
        cur.next = ListNode(v)
        cur = cur.next
    return dummy.next

def _ec_from_list_node(node):
    out = []
    seen = set()
    while node and id(node) not in seen:
        seen.add(id(node))
        out.append(node.val)
        node = node.next
    return out

def _ec_to_tree_node(arr):
    if not arr:
        return None
    root = TreeNode(arr[0])
    q = deque([root])
    i = 1
    while q and i < len(arr):
        node = q.popleft()
        if i < len(arr) and arr[i] is not None:
            node.left = TreeNode(arr[i])
            q.append(node.left)
        i += 1
        if i < len(arr) and arr[i] is not None:
            node.right = TreeNode(arr[i])
            q.append(node.right)
        i += 1
    return root

def _ec_from_tree_node(root):
    if not root:
        return []
    out = []
    q = deque([root])
    while q:
        node = q.popleft()
        if node is None:
            out.append(None)
        else:
            out.append(node.val)
            q.append(node.left)
            q.append(node.right)
    while out and out[-1] is None:
        out.pop()
    return out

def _ec_find_tree_node(root, target_val):
    if not root:
        return None
    if root.val == target_val:
        return root
    return _ec_find_tree_node(root.left, target_val) or _ec_find_tree_node(root.right, target_val)
`;

  const driver = `
if __name__ == "__main__":
    _raw = sys.stdin.read()
    _args = json.loads(_raw) if _raw.strip() else []
    _param_types = ${JSON.stringify(paramTypes)}
    _conv = []
    _root_ref = None
    for _idx, _t in enumerate(_param_types):
        _val = _args[_idx] if _idx < len(_args) else None
        if _t == "ListNode":
            _conv.append(_ec_to_list_node(_val))
        elif _t == "TreeNode":
            _root_ref = _ec_to_tree_node(_val)
            _conv.append(_root_ref)
        elif _t == "TreeNodeRef":
            _conv.append(_ec_find_tree_node(_root_ref, _val) or TreeNode(_val))
        else:
            _conv.append(_val)

    if "Solution" in globals() and hasattr(Solution, ${JSON.stringify(fnName)}):
        _res = getattr(Solution(), ${JSON.stringify(fnName)})(*_conv)
    else:
        _res = globals()[${JSON.stringify(fnName)}](*_conv)

    _ret_type = ${JSON.stringify(returnType)}
    if _ret_type == "ListNode":
        _out = json.dumps(_ec_from_list_node(_res), separators=(",", ":"))
    elif _ret_type == "TreeNode":
        _out = json.dumps(_ec_from_tree_node(_res), separators=(",", ":"))
    elif _ret_type == "TreeNodeVal":
        _out = str(_res.val if hasattr(_res, "val") else _res)
    elif isinstance(_res, str):
        _out = _res
    else:
        _out = json.dumps(_res, separators=(",", ":"))
    print("${RESULT_MARKER}" + _out)
`;

  return {
    sourceCode: `${helpers}\n${userCode}\n${driver}`,
    stdin: JSON.stringify(inputArgs),
  };
}

function buildJsHarness(signature, userCode, inputArgs) {
  const fnName = signature.functionName;
  const paramTypes = signature.params.map((p) => p.type);
  const returnType = signature.returns;

  const helpers = `
function ListNode(val, next) {
  this.val = val === undefined ? 0 : val;
  this.next = next === undefined ? null : next;
}
function TreeNode(val, left, right) {
  this.val = val === undefined ? 0 : val;
  this.left = left === undefined ? null : left;
  this.right = right === undefined ? null : right;
}
function _ecToListNode(arr) {
  const dummy = new ListNode(0);
  let cur = dummy;
  for (const v of (arr || [])) {
    cur.next = new ListNode(v);
    cur = cur.next;
  }
  return dummy.next;
}
function _ecFromListNode(node) {
  const out = [];
  const seen = new Set();
  while (node && !seen.has(node)) {
    seen.add(node);
    out.push(node.val);
    node = node.next;
  }
  return out;
}
function _ecToTreeNode(arr) {
  if (!arr || !arr.length) return null;
  const root = new TreeNode(arr[0]);
  const q = [root];
  let i = 1;
  while (q.length && i < arr.length) {
    const n = q.shift();
    if (i < arr.length && arr[i] !== null && arr[i] !== undefined) {
      n.left = new TreeNode(arr[i]);
      q.push(n.left);
    }
    i++;
    if (i < arr.length && arr[i] !== null && arr[i] !== undefined) {
      n.right = new TreeNode(arr[i]);
      q.push(n.right);
    }
    i++;
  }
  return root;
}
function _ecFromTreeNode(root) {
  if (!root) return [];
  const out = [];
  const q = [root];
  while (q.length) {
    const n = q.shift();
    if (!n) out.push(null);
    else {
      out.push(n.val);
      q.push(n.left || null);
      q.push(n.right || null);
    }
  }
  while (out.length && out[out.length - 1] === null) out.pop();
  return out;
}
function _ecFindTreeNode(root, val) {
  if (!root) return null;
  if (root.val === val) return root;
  return _ecFindTreeNode(root.left, val) || _ecFindTreeNode(root.right, val);
}
`;

  const driver = `
(function() {
  const fs = require('fs');
  const raw = fs.readFileSync(0, 'utf8');
  const args = raw.trim() ? JSON.parse(raw) : [];
  const paramTypes = ${JSON.stringify(paramTypes)};
  const conv = [];
  let rootRef = null;
  for (let i = 0; i < paramTypes.length; i++) {
    const t = paramTypes[i];
    const v = args[i];
    if (t === 'ListNode') conv.push(_ecToListNode(v));
    else if (t === 'TreeNode') { rootRef = _ecToTreeNode(v); conv.push(rootRef); }
    else if (t === 'TreeNodeRef') conv.push(_ecFindTreeNode(rootRef, v) || new TreeNode(v));
    else conv.push(v);
  }
  const res = ${fnName}(...conv);
  const retType = ${JSON.stringify(returnType)};
  let out;
  if (retType === 'ListNode') out = JSON.stringify(_ecFromListNode(res));
  else if (retType === 'TreeNode') out = JSON.stringify(_ecFromTreeNode(res));
  else if (retType === 'TreeNodeVal') out = String(res && res.val !== undefined ? res.val : res);
  else if (typeof res === 'string') out = res;
  else out = JSON.stringify(res);
  process.stdout.write('${RESULT_MARKER}' + out + '\\n');
})();
`;

  return {
    sourceCode: `${helpers}\n${userCode}\n${driver}`,
    stdin: JSON.stringify(inputArgs),
  };
}

function cppLiteral(type, val, varName) {
  if (type === 'int') return `int ${varName} = ${Number(val)};`;
  if (type === 'double') return `double ${varName} = ${Number(val)};`;
  if (type === 'bool') return `bool ${varName} = ${val ? 'true' : 'false'};`;
  if (type === 'string') return `std::string ${varName} = ${escapeCppString(val)};`;
  if (type === 'int[]') {
    const items = (val || []).map((n) => Number(n)).join(', ');
    return `std::vector<int> ${varName} = {${items}};`;
  }
  if (type === 'string[]') {
    const items = (val || []).map((s) => escapeCppString(s)).join(', ');
    return `std::vector<std::string> ${varName} = {${items}};`;
  }
  if (type === 'ListNode') {
    const items = (val || []).map((n) => Number(n)).join(', ');
    return `ListNode* ${varName} = _ecBuildList({${items}});`;
  }
  if (type === 'TreeNode') {
    const items = (val || [])
      .map((n) => (n === null || n === undefined ? '_EcOpt{false, 0}' : `_EcOpt{true, ${Number(n)}}`))
      .join(', ');
    return `TreeNode* ${varName} = _ecBuildTree({${items}});`;
  }
  return '';
}

function buildCppHarness(signature, userCode, inputArgs) {
  const fnName = signature.functionName;
  const preamble = `
#include <iostream>
#include <vector>
#include <string>
#include <queue>
#include <algorithm>
#include <unordered_map>
#include <unordered_set>
#include <stack>
#include <climits>
`;

  const needsListNode =
    signature.params.some((p) => p.type === 'ListNode') || signature.returns === 'ListNode';
  const needsTreeNode =
    signature.params.some((p) => p.type === 'TreeNode' || p.type === 'TreeNodeRef') ||
    signature.returns === 'TreeNode' ||
    signature.returns === 'TreeNodeVal';

  let nodeDefs = '';
  if (needsListNode && !/\bstruct\s+ListNode\b/.test(userCode)) {
    nodeDefs += `
struct ListNode {
    int val;
    ListNode *next;
    ListNode() : val(0), next(nullptr) {}
    ListNode(int x) : val(x), next(nullptr) {}
    ListNode(int x, ListNode *next) : val(x), next(next) {}
};
`;
  }
  if (needsTreeNode && !/\bstruct\s+TreeNode\b/.test(userCode)) {
    nodeDefs += `
struct TreeNode {
    int val;
    TreeNode *left;
    TreeNode *right;
    TreeNode() : val(0), left(nullptr), right(nullptr) {}
    TreeNode(int x) : val(x), left(nullptr), right(nullptr) {}
    TreeNode(int x, TreeNode *left, TreeNode *right) : val(x), left(left), right(right) {}
};
`;
  }

  let helpers = '';
  if (needsListNode) {
    helpers += `
inline ListNode* _ecBuildList(const std::vector<int>& arr) {
    ListNode dummy(0);
    ListNode* cur = &dummy;
    for (int v : arr) { cur->next = new ListNode(v); cur = cur->next; }
    return dummy.next;
}
inline void _ecPrintList(ListNode* head) {
    std::cout << "[";
    bool first = true;
    while (head) {
        if (!first) std::cout << ",";
        first = false;
        std::cout << head->val;
        head = head->next;
    }
    std::cout << "]";
}
`;
  }
  if (needsTreeNode) {
    helpers += `
struct _EcOpt { bool has; int val; };
inline TreeNode* _ecBuildTree(const std::vector<_EcOpt>& arr) {
    if (arr.empty() || !arr[0].has) return nullptr;
    TreeNode* root = new TreeNode(arr[0].val);
    std::queue<TreeNode*> q;
    q.push(root);
    size_t i = 1;
    while (!q.empty() && i < arr.size()) {
        TreeNode* n = q.front(); q.pop();
        if (i < arr.size() && arr[i].has) { n->left = new TreeNode(arr[i].val); q.push(n->left); }
        i++;
        if (i < arr.size() && arr[i].has) { n->right = new TreeNode(arr[i].val); q.push(n->right); }
        i++;
    }
    return root;
}
inline TreeNode* _ecFindTree(TreeNode* root, int val) {
    if (!root) return nullptr;
    if (root->val == val) return root;
    TreeNode* l = _ecFindTree(root->left, val);
    return l ? l : _ecFindTree(root->right, val);
}
inline void _ecPrintTree(TreeNode* root) {
    if (!root) { std::cout << "[]"; return; }
    std::vector<_EcOpt> vals;
    std::queue<TreeNode*> q;
    q.push(root);
    while (!q.empty()) {
        TreeNode* n = q.front(); q.pop();
        if (!n) vals.push_back(_EcOpt{false, 0});
        else { vals.push_back(_EcOpt{true, n->val}); q.push(n->left); q.push(n->right); }
    }
    while (!vals.empty() && !vals.back().has) vals.pop_back();
    std::cout << "[";
    for (size_t i = 0; i < vals.size(); i++) {
        if (i > 0) std::cout << ",";
        if (vals[i].has) std::cout << vals[i].val;
        else std::cout << "null";
    }
    std::cout << "]";
}
`;
  }

  const argLines = [];
  const callArgs = [];
  let treeRootVar = null;
  signature.params.forEach((p, idx) => {
    const varName = `_arg${idx}`;
    if (p.type === 'TreeNode') {
      treeRootVar = varName;
      argLines.push(cppLiteral('TreeNode', inputArgs[idx], varName));
    } else if (p.type === 'TreeNodeRef') {
      const targetVal = Number(inputArgs[idx]);
      argLines.push(
        `TreeNode* ${varName} = _ecFindTree(${treeRootVar}, ${targetVal}); if (!${varName}) ${varName} = new TreeNode(${targetVal});`
      );
    } else {
      argLines.push(cppLiteral(p.type, inputArgs[idx], varName));
    }
    callArgs.push(varName);
  });

  let printBlock = '';
  switch (signature.returns) {
    case 'int':
      printBlock = 'std::cout << _res;';
      break;
    case 'double':
      printBlock = 'std::cout << _res;';
      break;
    case 'bool':
      printBlock = 'std::cout << (_res ? "true" : "false");';
      break;
    case 'string':
      printBlock = 'std::cout << _res;';
      break;
    case 'int[]':
      printBlock = `std::cout << "["; for (size_t i = 0; i < _res.size(); i++) { if (i) std::cout << ","; std::cout << _res[i]; } std::cout << "]";`;
      break;
    case 'int[][]':
      printBlock = `std::cout << "["; for (size_t i = 0; i < _res.size(); i++) { if (i) std::cout << ","; std::cout << "["; for (size_t j = 0; j < _res[i].size(); j++) { if (j) std::cout << ","; std::cout << _res[i][j]; } std::cout << "]"; } std::cout << "]";`;
      break;
    case 'string[][]':
      printBlock = `
        std::cout << "[";
        for (size_t i = 0; i < _res.size(); i++) {
          if (i) std::cout << ",";
          std::cout << "[";
          for (size_t j = 0; j < _res[i].size(); j++) {
            if (j) std::cout << ",";
            std::cout << "\\"" << _res[i][j] << "\\"";
          }
          std::cout << "]";
        }
        std::cout << "]";`;
      break;
    case 'ListNode':
      printBlock = '_ecPrintList(_res);';
      break;
    case 'TreeNode':
      printBlock = '_ecPrintTree(_res);';
      break;
    case 'TreeNodeVal':
      printBlock = 'std::cout << (_res ? _res->val : 0);';
      break;
    default:
      printBlock = 'std::cout << _res;';
  }

  const mainFn = `
int main() {
    ${argLines.join('\n    ')}
    Solution _sol;
    auto _res = _sol.${fnName}(${callArgs.join(', ')});
    std::cout << "${RESULT_MARKER}";
    ${printBlock}
    std::cout << std::endl;
    return 0;
}
`;

  return {
    sourceCode: `${preamble}\n${nodeDefs}\n${userCode}\n${helpers}\n${mainFn}`,
    stdin: '',
  };
}

function javaLiteral(type, val, varName) {
  if (type === 'int') return `int ${varName} = ${Number(val)};`;
  if (type === 'double') return `double ${varName} = ${Number(val)};`;
  if (type === 'bool') return `boolean ${varName} = ${val ? 'true' : 'false'};`;
  if (type === 'string') return `String ${varName} = ${escapeJavaString(val)};`;
  if (type === 'int[]') {
    const items = (val || []).map((n) => Number(n)).join(', ');
    return `int[] ${varName} = new int[]{${items}};`;
  }
  if (type === 'string[]') {
    const items = (val || []).map((s) => escapeJavaString(s)).join(', ');
    return `String[] ${varName} = new String[]{${items}};`;
  }
  if (type === 'ListNode') {
    const items = (val || []).map((n) => Number(n)).join(', ');
    return `ListNode ${varName} = _ecBuildList(new int[]{${items}});`;
  }
  if (type === 'TreeNode') {
    const items = (val || [])
      .map((n) => (n === null || n === undefined ? 'null' : String(Number(n))))
      .join(', ');
    return `TreeNode ${varName} = _ecBuildTree(new Integer[]{${items}});`;
  }
  return '';
}

function buildJavaHarness(signature, userCode, inputArgs) {
  const fnName = signature.functionName;

  // Separate user import statements to keep them at the top of Main.java
  const importLines = [];
  const codeLines = [];
  for (const line of userCode.split('\n')) {
    if (/^\s*import\s+/.test(line)) {
      importLines.push(line);
    } else {
      codeLines.push(line);
    }
  }
  const cleanedUserCode = codeLines
    .join('\n')
    .replace(/\bpublic\s+class\s+Solution\b/g, 'class Solution');

  const needsListNode =
    signature.params.some((p) => p.type === 'ListNode') || signature.returns === 'ListNode';
  const needsTreeNode =
    signature.params.some((p) => p.type === 'TreeNode' || p.type === 'TreeNodeRef') ||
    signature.returns === 'TreeNode' ||
    signature.returns === 'TreeNodeVal';

  let nodeClasses = '';
  if (needsListNode && !/\bclass\s+ListNode\b/.test(cleanedUserCode)) {
    nodeClasses += `
class ListNode {
    int val;
    ListNode next;
    ListNode() {}
    ListNode(int val) { this.val = val; }
    ListNode(int val, ListNode next) { this.val = val; this.next = next; }
}
`;
  }
  if (needsTreeNode && !/\bclass\s+TreeNode\b/.test(cleanedUserCode)) {
    nodeClasses += `
class TreeNode {
    int val;
    TreeNode left;
    TreeNode right;
    TreeNode() {}
    TreeNode(int val) { this.val = val; }
    TreeNode(int val, TreeNode left, TreeNode right) { this.val = val; this.left = left; this.right = right; }
}
`;
  }

  const argLines = [];
  const callArgs = [];
  let treeRootVar = null;
  signature.params.forEach((p, idx) => {
    const varName = `_arg${idx}`;
    if (p.type === 'TreeNode') {
      treeRootVar = varName;
      argLines.push(javaLiteral('TreeNode', inputArgs[idx], varName));
    } else if (p.type === 'TreeNodeRef') {
      const targetVal = Number(inputArgs[idx]);
      argLines.push(
        `TreeNode ${varName} = _ecFindTree(${treeRootVar}, ${targetVal}); if (${varName} == null) ${varName} = new TreeNode(${targetVal});`
      );
    } else {
      argLines.push(javaLiteral(p.type, inputArgs[idx], varName));
    }
    callArgs.push(varName);
  });

  let printBlock = '';
  switch (signature.returns) {
    case 'int':
    case 'double':
    case 'bool':
    case 'string':
      printBlock = 'System.out.print(_res);';
      break;
    case 'int[]':
      printBlock = `
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < _res.length; i++) {
            if (i > 0) sb.append(",");
            sb.append(_res[i]);
        }
        sb.append("]");
        System.out.print(sb.toString());`;
      break;
    case 'int[][]':
      printBlock = `
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < _res.size(); i++) {
            if (i > 0) sb.append(",");
            sb.append("[");
            List<Integer> row = _res.get(i);
            for (int j = 0; j < row.size(); j++) {
                if (j > 0) sb.append(",");
                sb.append(row.get(j));
            }
            sb.append("]");
        }
        sb.append("]");
        System.out.print(sb.toString());`;
      break;
    case 'string[][]':
      printBlock = `
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < _res.size(); i++) {
            if (i > 0) sb.append(",");
            sb.append("[");
            List<String> row = _res.get(i);
            for (int j = 0; j < row.size(); j++) {
                if (j > 0) sb.append(",");
                sb.append("\\"").append(row.get(j)).append("\\"");
            }
            sb.append("]");
        }
        sb.append("]");
        System.out.print(sb.toString());`;
      break;
    case 'ListNode':
      printBlock = 'System.out.print(_ecPrintList(_res));';
      break;
    case 'TreeNode':
      printBlock = 'System.out.print(_ecPrintTree(_res));';
      break;
    case 'TreeNodeVal':
      printBlock = 'System.out.print(_res != null ? _res.val : 0);';
      break;
    default:
      printBlock = 'System.out.print(_res);';
  }

  const javaListHelpers = needsListNode
    ? `
    static ListNode _ecBuildList(int[] arr) {
        ListNode dummy = new ListNode(0), cur = dummy;
        for (int v : arr) { cur.next = new ListNode(v); cur = cur.next; }
        return dummy.next;
    }
    static String _ecPrintList(ListNode head) {
        StringBuilder sb = new StringBuilder("[");
        boolean first = true;
        while (head != null) {
            if (!first) sb.append(",");
            first = false;
            sb.append(head.val);
            head = head.next;
        }
        sb.append("]");
        return sb.toString();
    }`
    : '';

  const javaTreeHelpers = needsTreeNode
    ? `
    static TreeNode _ecBuildTree(Integer[] arr) {
        if (arr.length == 0 || arr[0] == null) return null;
        TreeNode root = new TreeNode(arr[0]);
        Queue<TreeNode> q = new LinkedList<>();
        q.offer(root);
        int i = 1;
        while (!q.isEmpty() && i < arr.length) {
            TreeNode n = q.poll();
            if (i < arr.length && arr[i] != null) { n.left = new TreeNode(arr[i]); q.offer(n.left); }
            i++;
            if (i < arr.length && arr[i] != null) { n.right = new TreeNode(arr[i]); q.offer(n.right); }
            i++;
        }
        return root;
    }
    static TreeNode _ecFindTree(TreeNode root, int val) {
        if (root == null) return null;
        if (root.val == val) return root;
        TreeNode l = _ecFindTree(root.left, val);
        return l != null ? l : _ecFindTree(root.right, val);
    }
    static String _ecPrintTree(TreeNode root) {
        if (root == null) return "[]";
        List<String> vals = new ArrayList<>();
        Queue<TreeNode> q = new LinkedList<>();
        q.offer(root);
        while (!q.isEmpty()) {
            TreeNode n = q.poll();
            if (n == null) vals.add("null");
            else { vals.add(String.valueOf(n.val)); q.offer(n.left); q.offer(n.right); }
        }
        int end = vals.size() - 1;
        while (end >= 0 && vals.get(end).equals("null")) end--;
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i <= end; i++) {
            if (i > 0) sb.append(",");
            sb.append(vals.get(i));
        }
        sb.append("]");
        return sb.toString();
    }`
    : '';

  const mainClass = `
import java.util.*;

${importLines.join('\n')}

${nodeClasses}

${cleanedUserCode}

public class Main {
${javaListHelpers}
${javaTreeHelpers}
    public static void main(String[] args) {
        ${argLines.join('\n        ')}
        Solution _sol = new Solution();
        var _res = _sol.${fnName}(${callArgs.join(', ')});
        System.out.print("${RESULT_MARKER}");
        ${printBlock}
        System.out.println();
    }
}
`;

  return {
    sourceCode: mainClass,
    stdin: '',
  };
}

function buildHarness(problem, language, userCode, testCase) {
  const signature = problem.signature || PROBLEM_SIGNATURES[problem.id];
  if (!signature || isStandaloneProgram(language, userCode)) {
    return {
      sourceCode: userCode,
      stdin: testCase.input || '',
      wrapped: false,
    };
  }

  let built;
  switch (language) {
    case 'python':
      built = buildPythonHarness(signature, userCode, testCase.inputArgs);
      break;
    case 'javascript':
      built = buildJsHarness(signature, userCode, testCase.inputArgs);
      break;
    case 'cpp':
      built = buildCppHarness(signature, userCode, testCase.inputArgs);
      break;
    case 'java':
      built = buildJavaHarness(signature, userCode, testCase.inputArgs);
      break;
    default:
      built = { sourceCode: userCode, stdin: testCase.input || '' };
  }
  return { ...built, wrapped: true };
}

function extractResultFromStdout(rawStdout, wrapped) {
  const text = rawStdout ?? '';
  if (!wrapped) {
    return {
      userStdout: text,
      actualOutput: text.trimEnd(),
    };
  }
  const idx = text.lastIndexOf(RESULT_MARKER);
  if (idx === -1) {
    return {
      userStdout: text,
      actualOutput: text.trimEnd(),
    };
  }
  const userStdout = text.slice(0, idx);
  const actualOutput = text.slice(idx + RESULT_MARKER.length).trimEnd();
  return { userStdout, actualOutput };
}

export function compareOutputs(actual, expected, signature = null) {
  const cleanActual = String(actual ?? '').trimEnd();
  const cleanExpected = String(expected ?? '').trimEnd();

  if (cleanActual === cleanExpected) return true;

  // Handle numeric/float tolerances (e.g., "2" vs "2.00000")
  if (signature?.returns === 'double') {
    const aNum = Number(cleanActual);
    const eNum = Number(cleanExpected);
    if (Number.isFinite(aNum) && Number.isFinite(eNum) && Math.abs(aNum - eNum) < 1e-5) {
      return true;
    }
  }

  // Handle unordered outer list of triplets (e.g., 3Sum)
  if (signature?.unorderedOuter) {
    try {
      const aArr = JSON.parse(cleanActual);
      const eArr = JSON.parse(cleanExpected);
      if (Array.isArray(aArr) && Array.isArray(eArr) && aArr.length === eArr.length) {
        const norm = (arr) =>
          arr.map((sub) => JSON.stringify([...sub].sort((x, y) => x - y))).sort();
        return JSON.stringify(norm(aArr)) === JSON.stringify(norm(eArr));
      }
    } catch {
      // fall through
    }
  }

  // Handle unordered nested string groups (e.g., Group Anagrams)
  if (signature?.unorderedNested) {
    try {
      const aArr = JSON.parse(cleanActual);
      const eArr = JSON.parse(cleanExpected);
      if (Array.isArray(aArr) && Array.isArray(eArr) && aArr.length === eArr.length) {
        const norm = (arr) =>
          arr.map((sub) => JSON.stringify([...sub].sort())).sort();
        return JSON.stringify(norm(aArr)) === JSON.stringify(norm(eArr));
      }
    } catch {
      // fall through
    }
  }

  return false;
}

async function runSingleTestCase(problem, language, code, testCase) {
  try {
    const { sourceCode, stdin, wrapped } = buildHarness(problem, language, code, testCase);
    const execRes = await executeCode({
      language,
      code: sourceCode,
      stdin,
      timeLimitMs: problem.timeLimitMs || 1500,
    });

    const { userStdout, actualOutput } = extractResultFromStdout(execRes.stdout, wrapped);
    const signature = problem.signature || PROBLEM_SIGNATURES[problem.id];

    let status = execRes.status;
    let passed = false;

    if (execRes.status === 'Accepted') {
      passed = compareOutputs(actualOutput, testCase.expectedOutput, signature);
      status = passed ? 'Accepted' : 'Wrong Answer';
    }

    return {
      testCaseDbId: testCase.dbId || null,
      caseNumber: testCase.caseNumber,
      isHidden: Boolean(testCase.isHidden),
      input: testCase.input,
      expectedOutput: String(testCase.expectedOutput ?? '').trimEnd(),
      actualOutput,
      passed,
      runtime: execRes.runtime,
      runtimeMs: execRes.runtimeMs,
      memory: execRes.memory,
      memoryKb: execRes.memoryKb,
      stdout: userStdout,
      stderr: execRes.stderr,
      status,
    };
  } catch (err) {
    return {
      testCaseDbId: testCase.dbId || null,
      caseNumber: testCase.caseNumber,
      isHidden: Boolean(testCase.isHidden),
      input: testCase.input,
      expectedOutput: String(testCase.expectedOutput ?? '').trimEnd(),
      actualOutput: '',
      passed: false,
      runtime: '0 ms',
      runtimeMs: 0,
      memory: '0.0 MB',
      memoryKb: 0,
      stdout: '',
      stderr: err?.message || 'Test execution failed.',
      status: 'Runtime Error',
    };
  }
}

/**
 * Run user code against visible sample test cases (Cases 1-3) for POST /api/run.
 */
export async function runSampleTests({ problemId, language, code }) {
  const lang = normalizeLanguage(language);
  const problem = await loadProblemWithTests(problemId);
  const sampleCases =
    problem.sampleTestCases.length > 0
      ? problem.sampleTestCases
      : problem.allTestCases.slice(0, 3);

  // Execute sample cases concurrently for snappy IDE feedback
  const results = await Promise.all(
    sampleCases.map((tc) => runSingleTestCase(problem, lang, code, tc))
  );

  const passedCount = results.filter((r) => r.passed).length;
  const totalCount = results.length;
  const allPassed = totalCount > 0 && passedCount === totalCount;

  const maxRuntimeMs = Math.max(0, ...results.map((r) => r.runtimeMs || 0));
  const maxMemoryKb = Math.max(0, ...results.map((r) => r.memoryKb || 0));
  const combinedStdout = results
    .map((r) => (r.stdout && r.stdout.trim() ? `[Case ${r.caseNumber}]\n${r.stdout.trimEnd()}` : ''))
    .filter(Boolean)
    .join('\n\n');

  const firstError = results.find((r) => r.status !== 'Accepted');

  return {
    allPassed,
    status: allPassed ? 'Accepted' : firstError?.status || 'Wrong Answer',
    passedCount,
    totalCount,
    runtime: `${Math.max(1, maxRuntimeMs)} ms`,
    memory: maxMemoryKb > 0 ? `${(maxMemoryKb / 1024).toFixed(1)} MB` : '0.0 MB',
    stdout: combinedStdout,
    stderr: firstError?.stderr || '',
    results: results.map(({ testCaseDbId, isHidden, runtimeMs, memoryKb, ...publicFields }) => publicFields),
  };
}

/**
 * Run user code against ALL test cases (visible + hidden edge cases) for POST /api/submit.
 * Stops early on Compilation Error or first failing test case.
 */
export async function evaluateFullSubmission({ problemId, language, code }) {
  const lang = normalizeLanguage(language);
  const problem = await loadProblemWithTests(problemId);
  const allCases = problem.allTestCases;

  const caseResults = [];
  let maxRuntimeMs = 0;
  let maxMemoryKb = 0;
  let overallStatus = 'Accepted';
  let firstFailure = null;
  const BATCH_SIZE = 3;

  for (let i = 0; i < allCases.length; i += BATCH_SIZE) {
    const batch = allCases.slice(i, i + BATCH_SIZE);
    const batchResults = await Promise.all(
      batch.map((tc) => runSingleTestCase(problem, lang, code, tc))
    );

    for (const res of batchResults) {
      caseResults.push(res);
      if (res.runtimeMs > maxRuntimeMs) maxRuntimeMs = res.runtimeMs;
      if (res.memoryKb > maxMemoryKb) maxMemoryKb = res.memoryKb;

      if (!res.passed) {
        overallStatus = res.status;
        firstFailure = {
          caseNumber: res.caseNumber,
          isHidden: res.isHidden,
          input: res.isHidden ? '[Hidden Edge Case]' : res.input,
          expectedOutput: res.isHidden ? '[Hidden]' : res.expectedOutput,
          actualOutput: res.isHidden ? '[Hidden]' : res.actualOutput,
          stderr: res.stderr,
          status: res.status,
        };
        break;
      }
    }

    if (firstFailure) break;
  }

  const passedCount = caseResults.filter((r) => r.passed).length;
  const totalCount = allCases.length;

  return {
    problem,
    language: lang,
    status: overallStatus,
    passedCount,
    totalCount,
    testCasesPassed: `${passedCount}/${totalCount} test cases passed`,
    runtimeMs: maxRuntimeMs,
    runtime: `${Math.max(1, maxRuntimeMs)} ms`,
    memoryKb: maxMemoryKb,
    memory: maxMemoryKb > 0 ? `${(maxMemoryKb / 1024).toFixed(1)} MB` : '0.0 MB',
    stderr: firstFailure?.stderr || '',
    failedCase: firstFailure,
    caseResults,
  };
}
