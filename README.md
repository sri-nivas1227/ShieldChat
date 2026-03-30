# ShieldChat — Foundation

Real-time chat app with MongoDB persistence, user auth (JWT), and Socket.IO.

## Stack
- **Frontend**: Next.js 14, React 18
- **Backend**: Express.js + Socket.IO 4
- **Database**: MongoDB (Mongoose)
- **Auth**: bcryptjs password hashing + JWT (7-day tokens)

---

## Prerequisites
- Node.js 18+
- MongoDB running locally (`mongod`) — or swap in an Atlas URI

---

## Setup & Run

### 1. Start MongoDB
```bash
mongod
# or: brew services start mongodb-community (macOS)
# or: sudo systemctl start mongod (Linux)
```

### 2. Backend
```bash
cd server
npm install
# Edit .env if needed (MONGO_URI, JWT_SECRET, PORT)
npm run dev
```
Server starts at **http://localhost:4000**

### 3. Frontend (new terminal)
```bash
cd client
npm install
npm run dev
```
Frontend starts at **http://localhost:3000**

---

## Environment Variables

### server/.env
| Variable | Default | Notes |
|---|---|---|
| `PORT` | `4000` | Server port |
| `MONGO_URI` | `mongodb://localhost:27017/shieldchat` | Swap for Atlas URI |
| `JWT_SECRET` | (set a strong random string) | Signs all JWTs |

### client/.env.local (optional)
```
NEXT_PUBLIC_SERVER_URL=http://localhost:4000
```

---

## Project Structure

```
chat-app/
├── server/
│   ├── index.js              # Express + Socket.IO server
│   ├── db.js                 # Mongoose connection
│   ├── .env                  # Environment variables
│   ├── models/
│   │   ├── User.js           # username + bcrypt password hash
│   │   └── Message.js        # global + private messages
│   ├── routes/
│   │   ├── auth.js           # POST /api/auth/register|login
│   │   └── messages.js       # GET /api/messages/global|dm/:userId
│   ├── middleware/
│   │   └── auth.js           # JWT requireAuth middleware
│   └── package.json
└── client/
    ├── src/
    │   ├── app/
    │   │   ├── layout.js
    │   │   └── page.js       # Auth screen + full chat UI
    │   └── lib/
    │       ├── socket.js     # Socket.IO client (token-authenticated)
    │       └── api.js        # REST helpers + session storage
    ├── jsconfig.json
    ├── next.config.js
    └── package.json
```

---

## Features
- Register / Login with username + password
- JWT stored in localStorage, sent on every socket connect and API request
- Unauthenticated sockets are rejected server-side
- Global "General" room — all users
- Click any user in sidebar → opens a private DM thread
- Last 50 messages of history loaded when opening each chat
- Join/leave notifications, typing indicators, unread badges
- Single-tab enforcement (signing in from a second tab kicks the first)
