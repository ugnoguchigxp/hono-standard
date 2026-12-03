import { useLocation } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import {
	LIVE_DEMO_CATEGORIES,
	type LiveDraft,
	liveDraftSchema,
	liveIdSchema,
} from "../../../../shared/schemas/live.schema";
import { Button, SelectInput, TextInput } from "../../ui";
import "./live.css";

export function LiveDemoForm({ demoId }: { demoId: string }) {
	const [draft, setDraft] = useState<LiveDraft>();
	const key = liveIdSchema.safeParse(demoId);

	const submit = (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		const data = new FormData(event.currentTarget);
		const parsed = liveDraftSchema.safeParse({
			title: data.get("title"),
			category: data.get("category"),
		});
		if (parsed.success) setDraft(parsed.data);
	};

	return (
		<main className="layout live-demo-layout" lang="ja">
			<section
				className="panel live-demo-form"
				data-testid={key.success ? `live-demo-${key.data}` : undefined}
			>
				<header>
					<h1>申請の下書き</h1>
					<p>Live からの操作を確認するデモ画面です。</p>
					{!key.success ? (
						<p role="status">
							自動操作を試すには、Live
							チャットの「操作先を開く」から開いてください。
						</p>
					) : null}
				</header>
				<form className="form-stack" onSubmit={submit}>
					<label htmlFor="live-demo-title">件名</label>
					<TextInput
						id="live-demo-title"
						name="title"
						required
						maxLength={100}
					/>
					<label htmlFor="live-demo-category">カテゴリ</label>
					<SelectInput
						id="live-demo-category"
						name="category"
						required
						defaultValue=""
					>
						<option value="" disabled>
							選択してください
						</option>
						{Object.entries(LIVE_DEMO_CATEGORIES).map(([value, label]) => (
							<option key={value} value={value}>
								{label}
							</option>
						))}
					</SelectInput>
					<div className="actions">
						<Button variant="primary" type="submit">
							下書きを作成
						</Button>
					</div>
				</form>
				{draft ? (
					<div className="live-draft-result" role="status">
						<h2>下書きができました</h2>
						<dl>
							<dt>件名</dt>
							<dd data-testid="draft-title">{draft.title}</dd>
							<dt>カテゴリ</dt>
							<dd data-testid="draft-category">
								{LIVE_DEMO_CATEGORIES[draft.category]}
							</dd>
						</dl>
					</div>
				) : null}
			</section>
		</main>
	);
}

export default function LiveDemo() {
	const demoId = useLocation({ select: (location) => location.hash });
	return <LiveDemoForm demoId={demoId} />;
}
