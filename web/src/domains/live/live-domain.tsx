import { AudioLines, ExternalLink, Mic, Send, Square } from "lucide-react";
import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import {
	LIVE_DEMO_PATH,
	type LiveConfig,
} from "../../../../shared/schemas/live.schema";
import { Button, TextInput } from "../../ui";
import { getLiveConfig } from "./live-api";
import { groupTranscript } from "./transcript";
import { useLiveSession } from "./use-live-session";
import "./live.css";

const phaseLabels = {
	idle: "待機中",
	connecting: "接続中",
	live: "音声で会話中",
	ending: "終了処理中",
};

export default function LiveDomain() {
	const audio = useRef<HTMLAudioElement>(null);
	const log = useRef<HTMLDivElement>(null);
	const followTranscript = useRef(true);
	const [config, setConfig] = useState<LiveConfig>();
	const [configError, setConfigError] = useState(false);
	const [demoId] = useState(() => globalThis.crypto?.randomUUID?.());
	const [draft, setDraft] = useState("");
	const [sending, setSending] = useState(false);
	const session = useLiveSession();
	const turns = useMemo(
		() => groupTranscript(session.fragments),
		[session.fragments],
	);

	useEffect(() => {
		const request = new AbortController();
		void getLiveConfig(request.signal)
			.then((value) => {
				if (!request.signal.aborted) setConfig(value);
			})
			.catch(() => {
				if (!request.signal.aborted) setConfigError(true);
			});
		return () => request.abort();
	}, []);

	useEffect(() => {
		if (turns.length && followTranscript.current && log.current)
			log.current.scrollTop = log.current.scrollHeight;
	}, [turns]);

	const submit = async (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		const text = draft.trim();
		if (!text || sending || session.busy || session.phase !== "live") return;
		setSending(true);
		try {
			if (await session.send(text)) setDraft("");
		} finally {
			setSending(false);
		}
	};

	return (
		<main className="layout live-layout" lang="ja">
			<section className="panel live-chat" aria-labelledby="live-title">
				<header className="live-chat-header">
					<div>
						<h1 id="live-title">Live チャット</h1>
						<p
							className="live-connection"
							data-phase={session.phase}
							role="status"
						>
							<span aria-hidden="true" />
							{phaseLabels[session.phase]}
						</p>
					</div>
					{session.phase === "idle" ? (
						<Button
							type="button"
							variant="primary"
							disabled={!config?.enabled}
							onClick={() => {
								if (audio.current) {
									followTranscript.current = true;
									void session.start(
										audio.current,
										config?.browserDemoEnabled ? demoId : undefined,
									);
								}
							}}
						>
							<Mic className="icon" aria-hidden="true" /> 音声を開始
						</Button>
					) : (
						<Button
							type="button"
							disabled={session.phase === "ending"}
							onClick={session.stop}
						>
							<Square className="icon" aria-hidden="true" />
							{session.phase === "connecting" ? "キャンセル" : "音声を終了"}
						</Button>
					)}
				</header>

				{configError ? (
					<p className="status error" role="alert">
						Live の設定を取得できませんでした。
					</p>
				) : null}
				{config?.enabled === false ? (
					<p className="live-notice">
						サーバーに OPENAI_API_KEY または OPEN_AI_API_KEY
						を設定すると音声を開始できます。
					</p>
				) : null}
				{session.error ? (
					<p className="status error" role="alert">
						{session.error}
					</p>
				) : null}

				<div
					className="chat-log live-transcript"
					ref={log}
					role="log"
					aria-live="off"
					aria-label="会話の文字起こし"
					onScroll={(event) => {
						const { scrollHeight, scrollTop, clientHeight } =
							event.currentTarget;
						followTranscript.current =
							scrollHeight - scrollTop - clientHeight < 48;
					}}
				>
					{turns.length === 0 ? (
						<div className="live-empty">
							<AudioLines width={28} height={28} aria-hidden="true" />
							<p>あなたと AI の発言がここに表示されます。</p>
						</div>
					) : (
						turns.map((turn) => (
							<article key={turn.id} className={`message message-${turn.role}`}>
								<header>{turn.role === "user" ? "あなた" : "AI"}</header>
								<p>{turn.text}</p>
							</article>
						))
					)}
				</div>

				{/* biome-ignore lint/a11y/useMediaCaption: Both speakers are transcribed in the adjacent log. */}
				<audio
					ref={audio}
					controls={session.playbackBlocked}
					hidden={!session.playbackBlocked}
					onPlaying={session.confirmPlayback}
					aria-label="AI の音声を再生"
				/>
				<form
					className="composer live-composer"
					onSubmit={(event) => void submit(event)}
				>
					<TextInput
						type="text"
						aria-label="メッセージ"
						value={draft}
						maxLength={1000}
						placeholder={
							session.phase === "live"
								? "メッセージを入力"
								: "音声を開始すると文字でも送信できます"
						}
						disabled={session.phase !== "live"}
						onChange={(event) => setDraft(event.target.value)}
					/>
					<Button
						type="submit"
						variant="primary"
						disabled={
							session.phase !== "live" ||
							session.busy ||
							sending ||
							!draft.trim()
						}
					>
						<Send className="icon" aria-hidden="true" /> 送信
					</Button>
				</form>
			</section>

			<aside
				className="panel live-activity"
				aria-labelledby="live-activity-title"
			>
				<div className="panel-header">
					<h2 id="live-activity-title">検索・ブラウザ操作</h2>
				</div>
				<div className="live-activity-body">
					{config?.browserDemoEnabled && demoId ? (
						<div className="live-demo-instructions">
							<a
								className="demo-button variant-outline"
								href={`${LIVE_DEMO_PATH}#${demoId}`}
								target="_blank"
								rel="noreferrer"
							>
								操作先を開く{" "}
								<ExternalLink className="icon" aria-hidden="true" />
							</a>
							<ol
								className="live-demo-steps"
								aria-label="備品貸出デモで試す質問"
							>
								<li>「台帳の使い方と、貸出期間、マイクの付属品を教えて」</li>
								<li>「マイクとプロジェクターは、今どちらが借りられる？」</li>
								<li>「空いている方で『設計レビュー用』の下書きを作って」</li>
							</ol>
						</div>
					) : null}
					{session.toolError ? (
						<p className="status error" role="alert">
							{session.toolError}
						</p>
					) : null}
					{session.activity.length === 0 ? (
						<p className="live-muted">
							資料が必要な質問をすると、ここに参照先が表示されます。
						</p>
					) : (
						<ol className="live-activity-list" aria-label="ツールの実行履歴">
							{session.activity.map((entry) => (
								<li key={entry.id}>
									<p className={`live-activity-result ${entry.status}`}>
										{entry.summary}
									</p>
									{entry.sources?.length ? (
										<ul className="live-sources">
											{entry.sources.map((source) => (
												<li key={source.id}>
													{source.href ? (
														<a
															href={source.href}
															target="_blank"
															rel="noreferrer"
														>
															{source.title}
														</a>
													) : (
														source.title
													)}{" "}
													<small>{source.locator}</small>
												</li>
											))}
										</ul>
									) : null}
								</li>
							))}
						</ol>
					)}
				</div>
			</aside>
		</main>
	);
}
