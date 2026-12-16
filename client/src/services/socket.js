import { io } from 'socket.io-client';

const SOCKET_URL = import.meta.env.VITE_SOCKET_URL || 'http://localhost:8000';

class BattleSocketService {
  constructor() {
    this.socket = null;
  }

  connect(authToken) {
    if (this.socket) return this.socket;

    this.socket = io(SOCKET_URL, {
      auth: { token: authToken },
      autoConnect: true,
      reconnection: true,
    });

    this.socket.on('connect', () => {
      console.log('Connected to backend socket:', this.socket.id);
    });

    this.socket.on('connect_error', (err) => {
      console.error('Socket connection error:', err.message);
    });

    return this.socket;
  }

  disconnect() {
    if (this.socket) {
      this.socket.disconnect();
      this.socket = null;
    }
  }

  joinMatchmaking({ difficulty, language, user }, onStatus, onMatchFound) {
    const socket = this.connect();

    const emitJoin = () => {
      socket.off('matchmaking:status');
      socket.off('matchmaking:matched');
      socket.on('matchmaking:status', onStatus);
      socket.on('matchmaking:matched', onMatchFound);
      socket.emit('matchmaking:join', { difficulty, language, user });
    };

    if (socket.connected) {
      emitJoin();
    } else {
      onStatus({
        status: 'searching',
        message: 'Connecting to live server...',
        ping: '15ms',
      });
      socket.once('connect', emitJoin);
    }
  }

  cancelMatchmaking() {
    if (this.socket && this.socket.connected) {
      this.socket.emit('matchmaking:cancel');
    }
  }

  subscribeToMatch(matchId, onOpponentEvent, metadata = {}) {
    const socket = this.connect();
    socket.emit('battle:join', {
      matchId,
      user: metadata.user || null,
      problemId: metadata.problemId || null,
    });
    socket.off('opponent:event');
    socket.on('opponent:event', onOpponentEvent);

    return () => {
      socket.off('opponent:event', onOpponentEvent);
    };
  }

  emitBattleEvent(matchId, event) {
    if (!matchId || !event) return;
    const socket = this.connect();
    socket.emit('battle:update', { matchId, event });
  }

  subscribeToMatchCompletion(matchId, onMatchCompleted) {
    const socket = this.connect();
    const handler = (payload) => {
      if (!payload?.matchId || payload.matchId === matchId) {
        onMatchCompleted(payload);
      }
    };
    socket.off('match:completed');
    socket.off('battle:over');
    socket.on('match:completed', handler);
    socket.on('battle:over', handler);

    return () => {
      socket.off('match:completed', handler);
      socket.off('battle:over', handler);
    };
  }
}

export const battleSocket = new BattleSocketService();