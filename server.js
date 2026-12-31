const http = require('http');
const fs = require('fs');
const crypto = require('crypto');
const questions = require('./questions.js');

const rooms = new Map();
const subjects = ['国語', '算数', '理科', '社会', '英語'];
const TOTAL = 100;

function shuffle(array) {
  const a = [...array];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function makeQuestions() {
  const result = [];

  for (const subject of subjects) {
    for (let level = 1; level <= 5; level++) {
      const pool = questions.filter(
        q => q.subject === subject && q.level === level
      );

      if (pool.length < 4) {
        throw new Error('問題数が不足しています');
      }

      result.push(
        ...shuffle(pool).slice(0, 4).map(q => ({
          ...q,
          options: shuffle(q.options || [])
        }))
      );
    }
  }

  return result;
}

function normalize(value) {
  return String(value ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[。！？!?.,、]+$/g, '')
    .replace(/\s+/g, '')
    .trim();
}

function isCorrect(question, answer) {
  const input = normalize(answer);

  if (!input) return false;

  return question.answers.some(
    a => normalize(a) === input
  );
}

function playerScore(player) {
  return player.answers.filter(a => a.correct).length;
}

function subjectScores(room, player) {
  return subjects.map(subject => [
    subject,
    player.answers.filter(
      (a, i) => a.correct &&
      room.q[i].subject === subject
    ).length
  ]);
}

function state(room, player) {
  const index = player.answers.length;
  const ready = room.players.length === 2;

  const done = ready &&
    room.players.every(p => p.answers.length === TOTAL);

  const q = ready && index < TOTAL
    ? room.q[index]
    : null;

  const players = room.players.map(p => ({
    name: p.name,
    count: p.answers.length,
    score: playerScore(p),
    subjects: subjectScores(room, p),
    finished: p.answers.length === TOTAL,
    isMe: p.token === player.token
  }));

  let winner = null;

  if (done) {
    if (players[0].score === players[1].score) {
      winner = '引き分け';
    } else {
      winner = players[0].score > players[1].score
        ? players[0].name
        : players[1].name;
    }
  }

  return {
    code: room.code,
    players,
    ready,
    index,
    total: TOTAL,
    done,
    winner,
    finished: index === TOTAL,
    lastResult: player.answers[index - 1] || null,
    question: q ? {
      subject: q.subject,
      level: q.level,
      text: q.text,
      type: q.type,
      options: q.options,
      number: index + 1,
      subjectNumber: index % 20 + 1
    } : null
  };
}

http.createServer(async (req, res) => {
  const send = (status, value) => {
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    });
    res.end(JSON.stringify(value));
  };

  try {
    if (['/', '/index.html'].includes(req.url.split('?')[0]) && req.method === 'GET') {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store'
      });

      return res.end(
        fs.readFileSync(__dirname + '/public/index.html')
      );
    }

    if (req.url !== '/api' || req.method !== 'POST') {
      return send(404, {
        error: 'ページがありません'
      });
    }

    let body = '';

    for await (const chunk of req) {
      body += chunk;

      if (body.length > 8192) {
        return send(413, {
          error: '入力が長すぎます'
        });
      }
    }

    const data = JSON.parse(body);

    let room = rooms.get(
      String(data.code || '').trim().toUpperCase()
    );

    if (data.action === 'create') {
      let code;

      do {
        code = crypto.randomBytes(3)
          .toString('hex')
          .toUpperCase();
      } while (rooms.has(code));

      room = {
        code,
        q: makeQuestions(),
        players: [],
        updatedAt: Date.now()
      };

      rooms.set(code, room);
    }

    if (!room) {
      return send(404, {
        error: 'ルームが見つかりません'
      });
    }

    room.updatedAt = Date.now();

    if (['create', 'join'].includes(data.action)) {
      if (room.players.length >= 2) {
        return send(409, {
          error: 'このルームは満員です'
        });
      }

      const player = {
        name: String(data.name || 'プレイヤー')
          .trim()
          .slice(0, 24) || 'プレイヤー',
        token: crypto.randomUUID(),
        answers: []
      };

      room.players.push(player);

      return send(200, {
        token: player.token,
        ...state(room, player)
      });
    }

    const player = room.players.find(
      p => p.token === data.token
    );

    if (!player) {
      return send(403, {
        error: '参加情報がありません'
      });
    }

    if (data.action === 'answer') {
      const index = player.answers.length;

      if (
        room.players.length !== 2 ||
        index >= TOTAL ||
        data.index !== index
      ) {
        return send(400, {
          error: '解答できません'
        });
      }

      const q = room.q[index];
      const answer = String(data.answer ?? '').trim();

      if (!answer || answer.length > 500) {
        return send(400, {
          error: '解答を入力してください'
        });
      }

      if (
        q.type === 'choice' &&
        !q.options.includes(answer)
      ) {
        return send(400, {
          error: '選択肢から選んでください'
        });
      }

      const correct = isCorrect(q, answer);

      player.answers.push({
        index,
        answer,
        correct,
        correctAnswer: q.answers[0],
        acceptedAnswers: q.answers,
        subject: q.subject
      });
    }

    return send(200, state(room, player));

  } catch (error) {
    console.error(error);

    return send(500, {
      error: '処理中にエラーが発生しました'
    });
  }

}).listen(process.env.PORT || 3000, '0.0.0.0');

setInterval(() => {
  const now = Date.now();

  for (const [code, room] of rooms) {
    if (now - room.updatedAt > 86400000) {
      rooms.delete(code);
    }
  }
}, 600000).unref();

console.log('登録問題数:', questions.length);

for (const subject of subjects) {
  console.log(
    subject,
    questions.filter(q => q.subject === subject).length
  );
}
