# Hono Standard

[![Bun](https://img.shields.io/badge/Bun-%23000000.svg?style=for-the-badge&logo=bun&logoColor=white)](https://bun.sh/)
[![Hono](https://img.shields.io/badge/Hono-%23E36022.svg?style=for-the-badge&logo=hono&logoColor=white)](https://hono.dev/)
[![React](https://img.shields.io/badge/React-%2320232a.svg?style=for-the-badge&logo=react&logoColor=%2361DAFB)](https://react.dev/)
[![SQLite](https://img.shields.io/badge/SQLite-%23003B57.svg?style=for-the-badge&logo=sqlite&logoColor=white)](https://www.sqlite.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-%23007ACC.svg?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![MIT License](https://img.shields.io/badge/License-MIT-green.svg?style=for-the-badge)](LICENSE.md)

Hono backend と React + Vite frontend を同一 origin で動かす、RAG app template です。Bun 内蔵の SQLite と Drizzle を使うユーザー認証、Markdown ingestion、hybrid retrieval、chat endpoint、React Router ベースの画面、コンポーネント showcase を含みます。

## 構成

| Path | Role |
| --- | --- |
| `api/app/hono.ts` | Hono app composition。middleware、API route、静的配信、`AppType` を登録 |
| `api/app/server.ts` | Bun server bootstrap |
| `api/app/env.ts` | runtime env parser |
| `api/config/appDefaults.ts` | 非シークレットの既定値 |
| `api/db/schema.ts` | Drizzle schema |
| `api/routes/auth.route.ts` | `/api/auth/*` route |
| `api/routes/health.route.ts` | `/api/health` route |
| `api/routes/sources.route.ts` | Markdown source reindex / category API |
| `api/routes/search.route.ts` | `/api/search` hybrid retrieval API |
| `api/routes/chat.route.ts` | `/api/chat` RAG chat API |
| `api/modules/live/` | GPT-Live のセッション、検索ツール、Playwright デモ |
| `api/modules/auth/` | password hash、JWT、cookie、auth service |
| `api/modules/sources/` | Markdown ingestion、source repository |
| `api/modules/rag/` | source retriever、search evidence |
| `api/providers/` | チャットモデル、Ruri 埋め込み、外部検索のアダプター |
| `api/middleware/auth.ts` | protected API middleware |
| `web/src/` | React frontend |
| `shared/schemas/` | frontend/backend で共有する Zod schema と API object type |
| `drizzle/` | SQL migrations |
| `scripts/verify.ts` | typecheck / lint / format / test / build の検証 pipeline |

## 前提

| Tool | 用途 |
| --- | --- |
| Bun 1.4.5 | package manager、runtime、scripts |
| Node.js | 開発・検証用。22.22.2 以降の 22 系、または 24.15.0 以降の 24 系 |
| Docker | Compose で動かす場合 |

## セットアップ

```bash
bun install
cp .env.example .env
bun run db:migrate
bun run auth:create-admin -- --email admin@example.com --name "Admin User"
bun run import:markdown
bun run dev
```

`auth:create-admin` は対話で password を読みます。自動化する場合は次のように標準入力から渡せます。

```bash
printf '%s\n' '<password>' | bun run auth:create-admin -- --email admin@example.com --name "Admin User" --password-stdin
```

取り込む Markdown は `wiki-knowledge/pages/<category>/` に配置します。SQLiteファイルはマイグレーション時に作成されます。

開発サーバーは `http://localhost:5173` で起動します。Vite dev server が frontend を配信し、`/api/*` は Hono に渡されます。

## Live チャットを試す

`RAG/live` の `/live` は、`gpt-live-1.1` と WebRTC を使う音声チャットです。ログインして「音声を開始」を選ぶと、あなたと AI の発言が同じ画面に文字で表示されます。接続中は文字で入力することもできます。文字起こしは画面を開いている間に表示します。

1. セットアップ手順に沿って DB とログインユーザーを用意します。GPT-Live を利用できる OpenAI プロジェクトキーを `OPENAI_API_KEY` または `OPEN_AI_API_KEY` に設定します。シェルで `export` している場合は、そのシェルからアプリを起動します。委譲先のモデルは `LIVE_RESPONSES_MODEL` で変更できます。既定は `gpt-5.6-terra` です。
2. 検索を試す場合は `CONTENT_ROOT/pages/<category>/` に Markdown を入れて `bun run import:markdown` を実行します。備品貸出デモでは、台帳の操作ガイド、貸出ルール、マイクの付属品の3資料を取り込めます。取り込み時に Ruri が文書の埋め込みを作ります。 [備品貸出デモ](examples/equipment-loan/README.md)
3. アプリを localhost または HTTPS で開いてログインし、ヘッダーの「Live」を選びます。「こんにちは」から始めて、「登録資料では備品貸出期間は何日ですか」と聞きます。資料が必要なときにエージェントが SQLite を検索し、根拠を音声で返します。参照先は「検索・ブラウザ操作」に表示されます。

### 起動済みのブラウザで申請の下書きを作る

1. アプリと同じマシンで起動済みの Chrome の `chrome://inspect/#remote-debugging` からリモートデバッグを有効にし、`LIVE_BROWSER_CDP=chrome` を設定します。すでにループバックのデバッグエンドポイントがある場合は、その URL を指定できます。Chrome に接続許可のダイアログが出たら許可します。 [Playwright の CDP 接続](https://playwright.dev/docs/api/class-browsertype#browser-type-connect-over-cdp)
2. `APP_URL` と同じオリジンで `/live` を開きます。たとえば既定値なら `http://localhost:5173/live` を使います。「操作先を開く」で専用タブを1枚開きます。
3. 音声を開始して「マイクとプロジェクターは、今どちらが借りられる？」と話すか入力します。Playwright が台帳で状態を確認します。続けて「空いている方で『設計レビュー用』の下書きを作って」と頼むと、Playwright が件名・カテゴリ・備品を入力して「下書きを作成」を押します。できあがった下書きは操作先タブで確認できます。会話を終えるには「音声を終了」を選びます。

Live のセッションと検索・操作履歴は実行中のアプリ内に保持します。デモフォームの下書きはブラウザ内に保持し、再読み込みすると消えます。別ホストで配信する場合は、その配信先のオリジンを `APP_URL` に設定します。既存の開発サーバーと並行して試す場合は、たとえば `APP_URL=http://localhost:5175` を設定して `bun run dev --port 5175` で起動します。

## 環境変数

非シークレットの既定値は `api/config/appDefaults.ts` にあります。`.env.example` は local development 向けの値です。

| Variable | Required | Description | Default |
| --- | --- | --- | --- |
| `NODE_ENV` | no | `development` / `test` / `production` | `development` |
| `DATABASE_URL` | no | SQLite database file path | `data/sqlite.db` |
| `CONTENT_ROOT` | no | Markdown source root。`pages/<category>/*.md` を index する | `./wiki-knowledge` |
| `AZURE_OPENAI_ENDPOINT` | text chat yes | Azure OpenAI endpoint | none |
| `AZURE_OPENAI_API_KEY` | text chat yes | Azure OpenAI API key | none |
| `AZURE_OPENAI_DEPLOYMENT` | no | chat completion deployment | `gpt-4o-mini` |
| `OPENAI_API_KEY` または `OPEN_AI_API_KEY` | Live yes | GPT-Live を利用できる OpenAI プロジェクトキー。両方設定した場合は `OPENAI_API_KEY` を優先します | none |
| `LIVE_RESPONSES_MODEL` | no | Live の委譲先 Responses モデル | `gpt-5.6-terra` |
| `LIVE_BROWSER_CDP` | browser demo yes | `chrome`、`msedge`、またはループバック上の CDP URL | none |
| `JWT_SECRET` | production yes | JWT signing secret。32 文字以上。production では未設定または dev default のままだと起動しません | dev default |
| `APP_URL` | no | public origin。cookie secure 既定値と CORS に使う | `http://localhost:5173` |
| `CORS_ORIGINS` | no | 追加許可 origin。カンマ区切り | `http://localhost:5173` |
| `AUTH_COOKIE_SECURE` | no | auth cookie に `Secure` を付けるか | production/HTTPS では `true` |
| `AUTH_COOKIE_SAME_SITE` | no | auth cookie SameSite | `lax` |
| `SECURITY_HEADERS_MODE` | no | HTTPS 前提 header の有効化方針。`auto` / `http` / `https` | `auto` |
| `LOGIN_RATE_LIMIT_MAX_ATTEMPTS` | no | email単位のlogin失敗許容回数 | `5` |
| `LOGIN_RATE_LIMIT_WINDOW_SECONDS` | no | login rate limitの集計期間（秒） | `300` |

`AUTH_COOKIE_SAME_SITE=none` を使う場合は、HTTPS の `APP_URL` または `AUTH_COOKIE_SECURE=true` が必要です。

## Scripts

| Command | Purpose |
| --- | --- |
| `bun run dev` | Vite + Hono dev server |
| `bun run start` | Bun server を直接起動 |
| `bun run auth:create-admin -- --email <email> --name "<name>"` | admin user 作成 |
| `bun run import:markdown` | `CONTENT_ROOT/pages/**.md` を source index に取り込む |
| `bun run db:migrate` | `drizzle/*.sql` を順番に適用 |
| `bun run db:generate` | Drizzle migration 生成 |
| `bun run db:migrate:drizzle` | `db:migrate` の別名 |
| `bun run db:backup -- <new-file>` | SQLite の一貫したスナップショットを作成・検証 |
| `bun run db:verify-backup -- <file>` | SQLite の整合性と外部キー制約を検証 |
| `bun run db:restore -- <file> <new-db-file>` | 新しい SQLite ファイルに復元 |
| `bun run verify:load` | 認証付きread/refresh workloadの回帰確認 |
| `bun run typecheck` | TypeScript check |
| `bun run lint` | Biome lint |
| `bun run format` | Biome format write |
| `bun run format:check` | Biome format check |
| `bun run test` | Vitest。Node backend test と jsdom React component/hook test を一括実行 |
| `bun run test:coverage` | Vitest coverage。React TSX を含む global threshold 95% を検証 |
| `bun run test:e2e` | Playwright smoke test。login と protected route を検証 |
| `bun run audit` | lockfile 上の dependency vulnerability を検証 |
| `bun run build` | Vite production build |
| `bun run verify` | typecheck、lint、format:check、test、build |

## API

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/health` | health check |
| `GET` | `/api/ready` | SQLite の書き込み、RAG schema、FTS5、migration の readiness check |
| `POST` | `/api/auth/login` | email/password login。httpOnly cookie を設定 |
| `POST` | `/api/auth/refresh` | refresh token rotation |
| `POST` | `/api/auth/logout` | refresh token revoke と cookie clear |
| `GET` | `/api/auth/me` | 現在の login user |
| `GET` | `/api/sources/health` | source index 設定確認 |
| `GET` | `/api/sources/categories` | indexed category 一覧 |
| `POST` | `/api/sources/reindex` | Markdown source を再取り込み |
| `POST` | `/api/search` | local Markdown の hybrid retrieval |
| `POST` | `/api/chat` | retrieved context を使った chat response |
| `GET` | `/api/live/config` | 音声とブラウザ操作デモの利用可否 |
| `POST` | `/api/live/sessions` | WebRTC のセッション作成と SDP 交換 |
| `GET` | `/api/live/sessions/:sessionId` | 自分の Live セッションの検索・操作履歴 |
| `POST` | `/api/live/sessions/:sessionId/messages` | 会話中の文字入力を送信 |
| `DELETE` | `/api/live/sessions/:sessionId` | 音声セッションを終了 |

`/api/auth/me` は access token が必要です。frontend client は 401 を受けると `/api/auth/refresh` を一度試し、成功した場合だけ元の request を再実行します。

API request / response の共有 schema は `shared/schemas/` に置きます。Backend route はその schema を `zValidator` で使い、frontend は `api/app/hono.ts` から export される `AppType` を `hono/client` に渡して API 型を共有します。

## Build / Runtime

```bash
bun run build
NODE_ENV=production bun run db:migrate
NODE_ENV=production bun run start
```

production では `JWT_SECRET` を必ず強いランダム値に変更してください。未設定または dev default のままの場合、アプリは起動時に失敗します。HTTPS で公開する場合は `APP_URL=https://...` とし、必要に応じて `AUTH_COOKIE_SECURE=true`、`SECURITY_HEADERS_MODE=https` を明示します。

`COMPOSE_JWT_SECRET='<32+ random chars>' docker compose up --build`でアプリを起動できます。SQLite は `./data/sqlite.db`、Markdown は `./data/wiki-knowledge` に保存します。起動時にマイグレーションを適用し、Docker HEALTHCHECK が `/api/ready` を確認します。停止、readiness、バックアップ、復元の手順は[`docs/operations.md`](docs/operations.md)を参照してください。

## 品質ゲート

通常の closeout は次を通します。

```bash
bun run verify
bun run audit
bun run verify:e2e
```

Delivery の必須 Gate、リスクに応じて追加する mutation / performance / vulnWorkbench security diagnostics、結果と証拠の扱いは [`docs/delivery-quality-gates.md`](docs/delivery-quality-gates.md) を参照してください。

## RAG Notes

- このブランチは SQLite 版の `RAG/sqlite` を元に Live チャットを追加した `RAG/live` です。RAG の共通 request schema は `shared/schemas/rag.schema.ts` にあります。
- 認証は optional UI として残しています。Home と Showcase は未ログインでも表示されます。
- `/api/sources/*`, `/api/search`, `/api/chat` は login が必要です。
- `CONTENT_ROOT/pages/<category>/*.md` を `bun run import:markdown` または `/api/sources/reindex` で index します。
- 全文検索は FTS5 と日本語の部分一致を組み合わせます。ベクトル検索はカテゴリで絞り込んだ埋め込みに対してコサイン類似度を計算します。検索コストは候補数に比例するため、ローカル利用や小規模な文書集合を想定しています。
- ベクトル検索は Ruri v3 の最小モデル `cl-nagoya/ruri-v3-30m` の8ビット ONNX 版を使います。最初の埋め込み生成時に約37 MBのモデルとトークナイザーを取得し、`data/ruri-models/` にキャッシュします。以降はキャッシュから読み込み、オフラインで埋め込みを生成できます。 [Ruri モデルカード](https://huggingface.co/cl-nagoya/ruri-v3-30m) [ONNX ファイル一覧](https://huggingface.co/onnx-community/ruri-v3-30m-ONNX/tree/main/onnx)
- 既存の SQLite 版の認証 DB には RAG のテーブルを追加できます。PostgreSQL 版から文書を利用する場合は、Markdown 原本を SQLite 版で再取り込みしてください。
- clone 後は `package.json` の name / description、README、`.env.example`、DB ファイルのパス、cookie/CORS/security 設定を利用先に合わせて見直してください。

### 既存の埋め込みを Ruri に切り替える

```bash
bun run db:migrate
bun run import:markdown
```

保存済みの文書は移行中も全文検索できます。再取り込みで、旧モデルのベクトルと埋め込み未生成の文書断片を Ruri の256次元ベクトルで埋めます。取り込み結果の `pendingFragmentEmbeddings` が `0` になれば、索引済みの文書断片がすべて切り替わっています。モデルの取得に失敗した場合は、接続を確認して再取り込みすると残りの処理を再開できます。
