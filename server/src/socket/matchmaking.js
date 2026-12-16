const waitingPlayers = [];
const activeMatches = new Map();
let ioInstance = null;

export function getIo() {
  return ioInstance;
}

export function getActiveMatch(matchId) {
  return activeMatches.get(matchId) || null;
}

export function markMatchCompleted(matchId, payload) {
  const match = activeMatches.get(matchId);
  if (match) {
    if (match.status === 'finished') return false;
    match.status = 'finished';
    match.endedAt = Date.now();
    match.result = payload;
  }
  if (ioInstance && matchId) {
    ioInstance.to(matchId).emit('match:completed', payload);
    ioInstance.to(matchId).emit('battle:over', payload);
  }
  return true;
}

export function setupMatchmaking(io) {
  ioInstance = io;

  io.on('connection', (socket) => {
    console.log('Player connected:', socket.id);

    // Matches: this.socket.emit('matchmaking:join', { difficulty, language, user })
    socket.on('matchmaking:join', ({ difficulty, language, user }) => {
      if (waitingPlayers.some((p) => p.socketId === socket.id)) return;

      const player = {
        socketId: socket.id,
        difficulty: difficulty || 'Medium',
        language: language || 'javascript',
        user: {
          id: user?.id || null,
          username: user?.username || `Coder_${socket.id.slice(0, 4)}`,
          rating: Number(user?.rating) || 1400,
          tier: user?.tier || 'Apprentice',
          avatar: (user?.username || 'CD').slice(0, 2).toUpperCase(),
        },
      };

      waitingPlayers.push(player);

      socket.emit('matchmaking:status', {
        status: 'searching',
        message: 'Connected to live pool. Waiting for a real opponent...',
        ping: '18ms',
      });

      if (waitingPlayers.length >= 2) {
        const p1 = waitingPlayers.shift();
        const p2 = waitingPlayers.shift();
        const matchId = `match_${Date.now()}`;
        const problemId = 'longest-unique-substring';

        const s1 = io.sockets.sockets.get(p1.socketId);
        const s2 = io.sockets.sockets.get(p2.socketId);

        s1?.join(matchId);
        s2?.join(matchId);

        activeMatches.set(matchId, {
          matchId,
          problemId,
          difficulty: p1.difficulty !== 'Any' ? p1.difficulty : p2.difficulty,
          status: 'active',
          startedAt: Date.now(),
          players: [p1.user, p2.user],
        });

        s1?.emit('matchmaking:matched', {
          matchId,
          opponent: p2.user,
          problemId,
          timeLimitSeconds: 15 * 60,
        });

        s2?.emit('matchmaking:matched', {
          matchId,
          opponent: p1.user,
          problemId,
          timeLimitSeconds: 15 * 60,
        });
      }
    });

    socket.on('matchmaking:cancel', () => {
      const index = waitingPlayers.findIndex((p) => p.socketId === socket.id);
      if (index !== -1) waitingPlayers.splice(index, 1);
    });

    // Live battle events (typing, test runs, submissions)
    socket.on('battle:join', ({ matchId, user, problemId } = {}) => {
      if (!matchId) return;
      socket.join(matchId);

      if (!String(matchId).startsWith('practice_')) {
        let match = activeMatches.get(matchId);
        if (!match) {
          match = {
            matchId,
            problemId: problemId || 'longest-unique-substring',
            status: 'active',
            startedAt: Date.now(),
            players: [],
          };
          activeMatches.set(matchId, match);
        }
        if (user?.username && !match.players.some((p) => p.username === user.username)) {
          match.players.push({
            id: user.id || null,
            username: user.username,
            rating: Number(user.rating) || 1400,
            tier: user.tier || 'Apprentice',
            avatar: user.username.slice(0, 2).toUpperCase(),
          });
        }
      }
    });

    socket.on('battle:update', ({ matchId, event } = {}) => {
      if (!matchId || !event) return;
      socket.to(matchId).emit('opponent:event', event);
    });

    socket.on('disconnect', () => {
      const index = waitingPlayers.findIndex((p) => p.socketId === socket.id);
      if (index !== -1) waitingPlayers.splice(index, 1);
    });
  });
}
