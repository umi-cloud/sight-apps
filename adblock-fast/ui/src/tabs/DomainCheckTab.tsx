import { useState } from 'preact/hooks';
import {
	BTN_DEFAULT_SM_CLS,
	BTN_PRIMARY_CLS,
	Callout,
	INPUT_CLS,
	SectionCard,
} from '@sight/sdk';
import { SearchIcon } from '../icons';
import { validateSingleDomain } from '../logic';

export interface CheckDomainResult {
	domain: string;
	result: 'allowed' | 'blocked' | 'clean';
	effective_mode: string;
}

interface DomainCheckTabProps {
	tr: (key: string, params?: Record<string, string | number>) => string;
	canMutate: boolean;
	mutating: boolean;
	onCheck: (domain: string) => Promise<CheckDomainResult | null>;
	onQuickAction: (
		domain: string,
		action: 'block' | 'allow' | 'unallow',
	) => Promise<CheckDomainResult | null>;
	onError: (err: unknown) => void;
}

export function DomainCheckTab({
	tr,
	canMutate,
	mutating,
	onCheck,
	onQuickAction,
	onError,
}: DomainCheckTabProps) {
	const [checkInput, setCheckInput] = useState('');
	const [checking, setChecking] = useState(false);
	const [checkResult, setCheckResult] = useState<CheckDomainResult | null>(null);

	const runCheck = async () => {
		const target = checkInput.trim();
		const invalid = validateSingleDomain(target);
		if (invalid) {
			onError(new Error(tr(invalid)));
			return;
		}
		setChecking(true);
		onError(null);
		try {
			const res = await onCheck(target);
			if (res) setCheckResult(res);
		} finally {
			setChecking(false);
		}
	};

	const runQuick = async (domain: string, action: 'block' | 'allow' | 'unallow') => {
		const res = await onQuickAction(domain, action);
		if (res) setCheckResult(res);
	};

	return (
		<SectionCard title={tr('section.check')} icon={<SearchIcon />}>
			<div class="space-y-3">
				<div class="flex flex-wrap items-center gap-2">
					<input
						type="text"
						class={`${INPUT_CLS} max-w-md flex-1`}
						value={checkInput}
						placeholder={tr('check.placeholder')}
						onInput={e => setCheckInput((e.target as HTMLInputElement).value)}
						onKeyDown={e => {
							if (e.key === 'Enter') {
								e.preventDefault();
								void runCheck();
							}
						}}
					/>
					<button
						type="button"
						disabled={checking || checkInput.trim() === ''}
						class={BTN_PRIMARY_CLS}
						onClick={() => void runCheck()}
					>
						{tr('action.check')}
					</button>
				</div>
				{checkResult && (
					<Callout
						tone={
							checkResult.result === 'allowed'
								? 'success'
								: checkResult.result === 'blocked'
									? 'warning'
									: 'info'
						}
						action={
							canMutate && (
								<button
									type="button"
									disabled={mutating}
									class={BTN_DEFAULT_SM_CLS}
									onClick={() =>
										void runQuick(
											checkResult.domain,
											checkResult.result === 'allowed'
												? 'unallow'
												: checkResult.result === 'blocked'
													? 'allow'
													: 'block',
										)
									}
								>
									{checkResult.result === 'allowed'
										? tr('check.action_unallow')
										: checkResult.result === 'blocked'
											? tr('check.action_allow')
											: tr('check.action_block')}
								</button>
							)
						}
					>
						{checkResult.result === 'allowed'
							? tr('check.allowed', { domain: checkResult.domain })
							: checkResult.result === 'blocked'
								? tr('check.blocked', {
										domain: checkResult.domain,
										mode:
											checkResult.effective_mode === 'singbox_ruleset'
												? tr('mode.singbox_ruleset')
												: tr('mode.dnsmasq'),
									})
								: tr('check.clean', { domain: checkResult.domain })}
					</Callout>
				)}
			</div>
		</SectionCard>
	);
}
