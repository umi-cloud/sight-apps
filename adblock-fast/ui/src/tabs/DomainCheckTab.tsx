import { useState } from 'preact/hooks';
import {
	BTN_DEFAULT_SM_CLS,
	BTN_PRIMARY_CLS,
	Badge,
	Callout,
	FormField,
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
}

export function DomainCheckTab({
	tr,
	canMutate,
	mutating,
	onCheck,
	onQuickAction,
}: DomainCheckTabProps) {
	const [checkInput, setCheckInput] = useState('');
	const [inputError, setInputError] = useState<string | null>(null);
	const [checking, setChecking] = useState(false);
	const [checkResult, setCheckResult] = useState<CheckDomainResult | null>(null);
	const [recent, setRecent] = useState<CheckDomainResult[]>([]);

	const recordResult = (res: CheckDomainResult) => {
		setCheckResult(res);
		setRecent(prev => [res, ...prev.filter(item => item.domain !== res.domain)].slice(0, 5));
	};

	const executeLookup = async (rawDomain: string) => {
		const target = rawDomain.trim();
		const invalid = validateSingleDomain(target);
		if (invalid) {
			setInputError(tr(invalid));
			return;
		}
		setInputError(null);
		setCheckInput(target);
		setChecking(true);
		try {
			const res = await onCheck(target);
			if (res) recordResult(res);
		} finally {
			setChecking(false);
		}
	};

	const runCheck = async (e?: Event) => {
		e?.preventDefault();
		await executeLookup(checkInput);
	};

	const runQuick = async (domain: string, action: 'block' | 'allow' | 'unallow') => {
		const res = await onQuickAction(domain, action);
		if (res) recordResult(res);
	};

	return (
		<SectionCard title={tr('section.check')} icon={<SearchIcon />}>
			<div class="space-y-4">
				<form onSubmit={e => void runCheck(e)} class="max-w-xl">
					<FormField label={tr('field.check_domain')} error={inputError ?? undefined} asGroup>
						<div class="flex items-center gap-2">
							<input
								type="text"
								class={`${INPUT_CLS} flex-1 font-mono`}
								value={checkInput}
								placeholder={tr('check.placeholder')}
								onInput={e => {
									setCheckInput((e.target as HTMLInputElement).value);
									if (inputError) setInputError(null);
								}}
							/>
							<button
								type="submit"
								disabled={checking || checkInput.trim() === ''}
								class={`${BTN_PRIMARY_CLS} shrink-0`}
							>
								{tr('action.check')}
							</button>
						</div>
					</FormField>
				</form>

				{recent.length > 0 && (
					<div class="flex flex-wrap items-center gap-1.5">
						<span class="text-xs text-muted">{tr('check.recent')}</span>
						{recent.map(item => (
							<button
								key={item.domain}
								type="button"
								disabled={checking}
								class="inline-flex cursor-pointer rounded-full border-0 bg-transparent p-0 transition-opacity hover:opacity-80 disabled:opacity-50"
								onClick={() => void executeLookup(item.domain)}
							>
								<Badge
									dot
									mono
									tone={
										item.result === 'allowed'
											? 'success'
											: item.result === 'blocked'
												? 'warning'
												: 'info'
									}
								>
									{item.domain}
								</Badge>
							</button>
						))}
					</div>
				)}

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
