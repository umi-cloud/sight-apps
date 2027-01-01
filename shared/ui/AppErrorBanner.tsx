import { Callout, ErrorBanner, errorText } from '@sight/sdk';
import { hasHostLocalizedError, resolveErrorMessage } from './error';

export function formatAppError(err: unknown): string {
	return resolveErrorMessage(err, errorText);
}

export function AppErrorBanner(props: {
	error: unknown;
	onRetry?: () => void;
	onDismiss?: () => void;
}) {
	if (hasHostLocalizedError(props.error)) {
		return <ErrorBanner error={props.error} onRetry={props.onRetry} />;
	}
	return (
		<Callout tone="danger" onClose={props.onDismiss}>
			{formatAppError(props.error)}
		</Callout>
	);
}
