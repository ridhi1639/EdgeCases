import { query } from '../src/db.js';
import { HttpError } from '../src/errors.js';
import { MOCK_PROBLEMS } from '../../client/src/services/mockData.js';

export const PROBLEM_SIGNATURES = {
  'longest-unique-substring': {
    functionName: 'lengthOfLongestSubstring',
    params: [{ name: 's', type: 'string' }],
    returns: 'int',
  },
  'two-sum-sorted': {
    functionName: 'twoSum',
    params: [{ name: 'numbers', type: 'int[]' }, { name: 'target', type: 'int' }],
    returns: 'int[]',
  },
  'trapping-rain-water': {
    functionName: 'trap',
    params: [{ name: 'height', type: 'int[]' }],
    returns: 'int',
  },
  'median-two-sorted-arrays': {
    functionName: 'findMedianSortedArrays',
    params: [{ name: 'nums1', type: 'int[]' }, { name: 'nums2', type: 'int[]' }],
    returns: 'double',
  },
  'valid-parentheses': {
    functionName: 'isValid',
    params: [{ name: 's', type: 'string' }],
    returns: 'bool',
  },
  'reverse-linked-list': {
    functionName: 'reverseList',
    params: [{ name: 'head', type: 'ListNode' }],
    returns: 'ListNode',
  },
  'container-with-most-water': {
    functionName: 'maxArea',
    params: [{ name: 'height', type: 'int[]' }],
    returns: 'int',
  },
  'maximum-subarray': {
    functionName: 'maxSubArray',
    params: [{ name: 'nums', type: 'int[]' }],
    returns: 'int',
  },
  'three-sum': {
    functionName: 'threeSum',
    params: [{ name: 'nums', type: 'int[]' }],
    returns: 'int[][]',
    unorderedOuter: true,
  },
  'search-rotated-sorted-array': {
    functionName: 'search',
    params: [{ name: 'nums', type: 'int[]' }, { name: 'target', type: 'int' }],
    returns: 'int',
  },
  'merge-two-sorted-lists': {
    functionName: 'mergeTwoLists',
    params: [{ name: 'list1', type: 'ListNode' }, { name: 'list2', type: 'ListNode' }],
    returns: 'ListNode',
  },
  'best-time-to-buy-and-sell-stock': {
    functionName: 'maxProfit',
    params: [{ name: 'prices', type: 'int[]' }],
    returns: 'int',
  },
  'invert-binary-tree': {
    functionName: 'invertTree',
    params: [{ name: 'root', type: 'TreeNode' }],
    returns: 'TreeNode',
  },
  'lowest-common-ancestor-bst': {
    functionName: 'lowestCommonAncestor',
    params: [
      { name: 'root', type: 'TreeNode' },
      { name: 'p', type: 'TreeNodeRef' },
      { name: 'q', type: 'TreeNodeRef' },
    ],
    returns: 'TreeNodeVal',
  },
  'climbing-stairs': {
    functionName: 'climbStairs',
    params: [{ name: 'n', type: 'int' }],
    returns: 'int',
  },
  'valid-anagram': {
    functionName: 'isAnagram',
    params: [{ name: 's', type: 'string' }, { name: 't', type: 'string' }],
    returns: 'bool',
  },
  'product-of-array-except-self': {
    functionName: 'productExceptSelf',
    params: [{ name: 'nums', type: 'int[]' }],
    returns: 'int[]',
  },
  'coin-change': {
    functionName: 'coinChange',
    params: [{ name: 'coins', type: 'int[]' }, { name: 'amount', type: 'int' }],
    returns: 'int',
  },
  'group-anagrams': {
    functionName: 'groupAnagrams',
    params: [{ name: 'strs', type: 'string[]' }],
    returns: 'string[][]',
    unorderedNested: true,
  },
  'binary-tree-level-order-traversal': {
    functionName: 'levelOrder',
    params: [{ name: 'root', type: 'TreeNode' }],
    returns: 'int[][]',
  },
};

function splitArguments(input) {
  const parts = [];
  let start = 0;
  let depth = 0;
  let quote = null;
  let escaped = false;

  for (let i = 0; i < input.length; i++) {
    const char = input[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (char === '\\' && quote) {
      escaped = true;
      continue;
    }
    if (quote) {
      if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
    } else if ('[({'.includes(char)) {
      depth++;
    } else if (']})'.includes(char)) {
      depth--;
    } else if (char === ',' && depth === 0) {
      parts.push(input.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(input.slice(start).trim());
  return parts.filter(Boolean);
}

export function parseDisplayInputToArgs(input) {
  if (Array.isArray(input)) return input;
  if (typeof input !== 'string') return [input];
  const trimmed = input.trim();
  if (!trimmed) return [];
  return splitArguments(trimmed).map((part) => {
    const equalsIndex = part.indexOf('=');
    const value = equalsIndex >= 0 ? part.slice(equalsIndex + 1).trim() : part;
    try {
      return JSON.parse(value);
    } catch {
      return value;
    }
  });
}

function normalizeExpectedOutput(expected) {
  if (typeof expected === 'string') return expected;
  if (expected === null || expected === undefined) return '';
  return JSON.stringify(expected);
}

function buildFromMock(idOrSlug) {
  const mock = MOCK_PROBLEMS.find((p) => p.id === idOrSlug || p.slug === idOrSlug);
  if (!mock) return null;

  const sig = PROBLEM_SIGNATURES[mock.id] || null;
  const allTestCases = (mock.testCases || []).map((tc, idx) => ({
    id: tc.id || null,
    dbId: null,
    caseNumber: idx + 1,
    input: tc.input,
    inputArgs: parseDisplayInputToArgs(tc.input),
    expectedOutput: normalizeExpectedOutput(tc.expectedOutput),
    isHidden: Boolean(tc.isHidden),
    explanation: tc.explanation || null,
  }));

  return {
    id: mock.id,
    slug: mock.slug,
    title: mock.title,
    difficulty: mock.difficulty,
    topic: mock.topic,
    timeLimitMs: parseInt(mock.timeLimit, 10) || 1500,
    memoryLimitMb: parseInt(mock.memoryLimit, 10) || 256,
    functionName: sig?.functionName || null,
    signature: sig,
    starterCode: mock.starterCode || {},
    sampleTestCases: allTestCases.filter((tc) => !tc.isHidden),
    allTestCases,
    source: 'mock',
  };
}

/**
 * Load a problem with its starter code and both visible + hidden test cases.
 * Uses PostgreSQL first and falls back cleanly to mockData.js if DB is unconfigured or unseeded.
 */
export async function loadProblemWithTests(idOrSlug) {
  try {
    const probRes = await query(
      `SELECT id, slug, title, difficulty, topic,
              time_limit_ms AS "timeLimitMs",
              memory_limit_mb AS "memoryLimitMb",
              function_name AS "functionName",
              signature
         FROM problems
        WHERE id = $1 OR slug = $1
        LIMIT 1`,
      [idOrSlug]
    );

    if (probRes.rows.length > 0) {
      const prob = probRes.rows[0];
      const [starterRes, testRes] = await Promise.all([
        query('SELECT language, code FROM problem_starter_code WHERE problem_id = $1', [prob.id]),
        query(
          `SELECT id, sort_order, display_input AS input, input_args AS "inputArgs",
                  expected, is_hidden AS "isHidden", explanation
             FROM test_cases
            WHERE problem_id = $1
            ORDER BY sort_order ASC, id ASC`,
          [prob.id]
        ),
      ]);

      const starterCode = {};
      for (const row of starterRes.rows) {
        starterCode[row.language] = row.code;
      }

      if (testRes.rows.length > 0) {
        const sig = prob.signature || PROBLEM_SIGNATURES[prob.id] || null;
        const allTestCases = testRes.rows.map((tc, idx) => ({
          id: String(tc.id),
          dbId: tc.id,
          caseNumber: idx + 1,
          input: tc.input,
          inputArgs: Array.isArray(tc.inputArgs) ? tc.inputArgs : parseDisplayInputToArgs(tc.input),
          expectedOutput: normalizeExpectedOutput(tc.expected),
          isHidden: Boolean(tc.isHidden),
          explanation: tc.explanation || null,
        }));

        return {
          id: prob.id,
          slug: prob.slug,
          title: prob.title,
          difficulty: prob.difficulty,
          topic: prob.topic,
          timeLimitMs: prob.timeLimitMs || 1500,
          memoryLimitMb: prob.memoryLimitMb || 256,
          functionName: prob.functionName || sig?.functionName || null,
          signature: sig,
          starterCode,
          sampleTestCases: allTestCases.filter((tc) => !tc.isHidden),
          allTestCases,
          source: 'db',
        };
      }
    }
  } catch (err) {
    console.warn(`[problemLoader] DB lookup fallback for "${idOrSlug}": ${err.message}`);
  }

  const fromMock = buildFromMock(idOrSlug);
  if (!fromMock) {
    throw new HttpError(404, `Problem "${idOrSlug}" not found.`);
  }
  return fromMock;
}
