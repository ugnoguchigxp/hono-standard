import { useLocation } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import {
	LIVE_DEMO_AVAILABILITY,
	LIVE_DEMO_CATEGORIES,
	LIVE_DEMO_EQUIPMENT,
	type LiveDraft,
	liveDraftSchema,
	liveIdSchema,
} from "../../../../shared/schemas/live.schema";
import { Button, SelectInput, TextInput } from "../../ui";
import "./live.css";

const equipmentLedger = [
	{ id: "microphone", availability: "available" },
	{ id: "projector", availability: "reserved" },
	{ id: "speaker", availability: "maintenance" },
] as const;

export function LiveDemoForm({ demoId }: { demoId: string }) {
	const [{ draft, revision }, setDraft] = useState<{
		draft?: LiveDraft;
		revision: number;
	}>({ revision: 0 });
	const [formError, setFormError] = useState<string | null>(null);
	const key = liveIdSchema.safeParse(demoId);

	const submit = (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		const data = new FormData(event.currentTarget);
		const parsed = liveDraftSchema.safeParse({
			title: data.get("title"),
			category: data.get("category"),
			equipmentId: data.get("equipmentId") || null,
		});
		if (!parsed.success) {
			setFormError(
				"件名とカテゴリを入力してください。備品を指定する場合は「備品貸出」を選びます。",
			);
			return;
		}
		const item = equipmentLedger.find(
			({ id }) => id === parsed.data.equipmentId,
		);
		if (item && item.availability !== "available") {
			setFormError(
				`「${LIVE_DEMO_EQUIPMENT[item.id]}」は${LIVE_DEMO_AVAILABILITY[item.availability]}です。`,
			);
			return;
		}
		setFormError(null);
		setDraft((previous) => ({
			draft: parsed.data,
			revision: previous.revision + 1,
		}));
	};

	return (
		<main className="layout live-demo-layout" lang="ja">
			<section
				className="panel live-demo-form"
				data-testid={key.success ? `live-demo-${key.data}` : undefined}
				data-draft-revision={revision}
			>
				<header>
					<h1>備品貸出台帳</h1>
					<p>空いている備品を確認し、貸出申請の下書きを作れます。</p>
					{!key.success ? (
						<p role="status">
							自動操作を試すには、Live
							チャットの「操作先を開く」から開いてください。
						</p>
					) : null}
				</header>
				<div className="live-demo-columns">
					<section aria-labelledby="live-demo-ledger-title">
						<h2 id="live-demo-ledger-title">備品一覧</h2>
						<table
							className="live-demo-ledger"
							aria-labelledby="live-demo-ledger-title"
							data-testid="equipment-table"
						>
							<thead>
								<tr>
									<th scope="col">備品</th>
									<th scope="col">貸出状況</th>
								</tr>
							</thead>
							<tbody>
								{equipmentLedger.map(({ id, availability }) => (
									<tr
										key={id}
										data-testid={`equipment-${id}`}
										data-equipment-id={id}
										data-availability={availability}
									>
										<th scope="row">{LIVE_DEMO_EQUIPMENT[id]}</th>
										<td>
											<span
												className="live-demo-availability"
												data-availability={availability}
											>
												{LIVE_DEMO_AVAILABILITY[availability]}
											</span>
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</section>
					<section aria-labelledby="live-demo-draft-title">
						<h2 id="live-demo-draft-title">申請の下書き</h2>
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
							<label htmlFor="live-demo-equipment">備品</label>
							<SelectInput
								id="live-demo-equipment"
								name="equipmentId"
								defaultValue=""
							>
								<option value="">指定なし</option>
								{equipmentLedger.map(({ id, availability }) => (
									<option value={id} key={id}>
										{LIVE_DEMO_EQUIPMENT[id]}（
										{LIVE_DEMO_AVAILABILITY[availability]}）
									</option>
								))}
							</SelectInput>
							{formError ? (
								<p className="status error" role="alert">
									{formError}
								</p>
							) : null}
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
									<dt>備品</dt>
									<dd data-testid="draft-equipment">
										{draft.equipmentId
											? LIVE_DEMO_EQUIPMENT[draft.equipmentId]
											: "指定なし"}
									</dd>
								</dl>
							</div>
						) : null}
					</section>
				</div>
			</section>
		</main>
	);
}

export default function LiveDemo() {
	const demoId = useLocation({ select: (location) => location.hash });
	return <LiveDemoForm demoId={demoId} />;
}
