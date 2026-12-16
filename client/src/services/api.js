// Edge Cases — Centralized API Client & Service Modules
import axios from 'axios';
import {
  INITIAL_USER,
  MOCK_PROBLEMS,
  MOCK_LEADERBOARD,
  MOCK_BATTLES_HISTORY,
  MOCK_RATING_TIMELINE,
} from './mockData';

const BASE_URL = import.meta.env.VITE_API_BASE_URL || '/api';

// Create configured Axios instance
export const apiClient = axios.create({
  baseURL: BASE_URL,
  withCredentials: true, // Supports secure HTTP-only cookie authentication
  headers: {
    'Content-Type': 'application/json',
  },
  timeout: 30000,
});

// Response interceptor for centralized error logging
apiClient.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response && error.response.status === 401) {
      console.warn('API Unauthorized response (session expired or unauthenticated)');
    }
    return Promise.reject(error);
  }
);

const MOCK_AUTH_STORAGE_KEY = 'edgecases_auth_user_v1';
const USE_MOCK = import.meta.env.VITE_USE_MOCK !== 'false';
const USE_MOCK_PROBLEMS = import.meta.env.VITE_USE_MOCK_PROBLEMS !== 'false';

/* --- Authentication API Services --- */
export const authApi = {
  async getCurrentUser() {
    if (!USE_MOCK) {
      const res = await apiClient.get('/auth/me');
      return res.data;
    }
    const saved = localStorage.getItem(MOCK_AUTH_STORAGE_KEY);
    if (saved) {
      try {
        return JSON.parse(saved);
      } catch {
        return null;
      }
    }
    return null;
  },

  async login({ email, password, rememberMe }) {
    if (!USE_MOCK) {
      const res = await apiClient.post('/auth/login', { email, password, rememberMe });
      return res.data;
    }
    await new Promise((r) => setTimeout(r, 600));
    if (password.length < 6) {
      throw new Error('Invalid credentials. Password must be at least 6 characters.');
    }
    const user = {
      ...INITIAL_USER,
      email,
    };
    localStorage.setItem(MOCK_AUTH_STORAGE_KEY, JSON.stringify(user));
    return user;
  },

  async signup({ fullName, username, email, password }) {
    if (!USE_MOCK) {
      const res = await apiClient.post('/auth/signup', { fullName, username, email, password });
      return res.data;
    }
    await new Promise((r) => setTimeout(r, 700));
    const user = {
      ...INITIAL_USER,
      id: `usr_${Date.now()}`,
      fullName,
      username,
      email,
      rating: 1400,
      ratingChange: '+0',
      tier: 'Apprentice',
      battlesCount: 0,
      wins: 0,
      losses: 0,
      winRate: '0%',
      streak: 0,
      solvedProblemIds: [],
    };
    localStorage.setItem(MOCK_AUTH_STORAGE_KEY, JSON.stringify(user));
    return user;
  },

  async logout() {
    if (!USE_MOCK) {
      await apiClient.post('/auth/logout');
    }
    localStorage.removeItem(MOCK_AUTH_STORAGE_KEY);
    return true;
  },
};

/* --- Problems Service --- */
export const problemsApi = {
  async getProblems({ difficulty, topic, search } = {}) {
    if (!USE_MOCK_PROBLEMS) {
      const res = await apiClient.get('/problems', { params: { difficulty, topic, search } });
      return res.data;
    }
    let list = [...MOCK_PROBLEMS];
    if (difficulty && difficulty !== 'All') {
      list = list.filter((p) => p.difficulty.toLowerCase() === difficulty.toLowerCase());
    }
    if (topic && topic !== 'All') {
      list = list.filter((p) => p.topic.toLowerCase() === topic.toLowerCase());
    }
    if (search && search.trim()) {
      const q = search.toLowerCase();
      list = list.filter((p) => p.title.toLowerCase().includes(q) || p.topic.toLowerCase().includes(q));
    }
    return list;
  },

  async getProblemById(idOrSlug) {
    if (!USE_MOCK_PROBLEMS) {
      const res = await apiClient.get(`/problems/${idOrSlug}`);
      return res.data;
    }
    try {
      const res = await apiClient.get(`/problems/${idOrSlug}`);
      return res.data;
    } catch {
      return MOCK_PROBLEMS.find((p) => p.id === idOrSlug || p.slug === idOrSlug) || MOCK_PROBLEMS[0];
    }
  },
};

/* --- Leaderboard Service --- */
export const leaderboardApi = {
  async getLeaderboard(timeframe = 'all-time') {
    try {
      const res = await apiClient.get('/leaderboard', { params: { timeframe } });
      if (Array.isArray(res.data) && res.data.length > 0) {
        return res.data;
      }
    } catch (err) {
      if (!USE_MOCK) throw err;
      console.warn('Leaderboard backend unavailable, using fallback:', err.message);
    }
    return MOCK_LEADERBOARD;
  },
};

/* --- Compiler & Judge Helpers --- */
export async function executeCode(language, code, stdin = '') {
  const res = await apiClient.post('/execute', { language, code, stdin });
  return res.data;
}

export async function runSampleTests(problemId, language, code) {
  try {
    const res = await apiClient.post('/run', { problemId, language, code });
    return res.data;
  } catch (err) {
    if (err.response?.data?.error) {
      throw new Error(err.response.data.error);
    }
    throw err;
  }
}

export async function submitSolution(payloadOrProblemId, maybeLanguage, maybeCode) {
  const payload =
    typeof payloadOrProblemId === 'object' && payloadOrProblemId !== null
      ? payloadOrProblemId
      : { problemId: payloadOrProblemId, language: maybeLanguage, code: maybeCode };

  try {
    const res = await apiClient.post('/submit', payload);
    return res.data;
  } catch (err) {
    if (err.response?.data?.error) {
      throw new Error(err.response.data.error);
    }
    throw err;
  }
}

/* --- Matches & Battle Service --- */
export const matchApi = {
  async getRecentMatches(userId) {
    try {
      const res = await apiClient.get('/matches/recent', { params: userId ? { userId } : undefined });
      if (Array.isArray(res.data)) {
        return res.data;
      }
    } catch (err) {
      if (!USE_MOCK) throw err;
      console.warn('Recent matches backend unavailable, using fallback:', err.message);
    }
    return MOCK_BATTLES_HISTORY;
  },

  async getRatingProgression(userId) {
    try {
      const res = await apiClient.get('/matches/rating-history', { params: userId ? { userId } : undefined });
      if (Array.isArray(res.data) && res.data.length >= 2) {
        return res.data;
      }
    } catch (err) {
      if (!USE_MOCK) throw err;
      console.warn('Rating history backend unavailable, using fallback:', err.message);
    }
    return MOCK_RATING_TIMELINE;
  },

  async forfeitMatch(matchId, userId) {
    try {
      const res = await apiClient.post(`/matches/${matchId}/forfeit`, { userId });
      return res.data;
    } catch {
      return { ok: true, matchId, eloDelta: -18 };
    }
  },

  async runTests(problemId, language, code) {
    return runSampleTests(problemId, language, code);
  },

  async submitSolution(payloadOrProblemId, language, code) {
    return submitSolution(payloadOrProblemId, language, code);
  },
};
