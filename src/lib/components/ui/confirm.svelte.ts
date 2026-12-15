/** One confirm dialog for the whole app: `if (await confirm({ … })) …` */
export interface ConfirmOptions {
	title: string;
	body: string;
	action: string;
	danger?: boolean;
}

export const confirmState = $state<{ options: ConfirmOptions | null; open: boolean }>({
	options: null,
	open: false
});
let settle: ((confirmed: boolean) => void) | null = null;

export function confirm(options: ConfirmOptions): Promise<boolean> {
	settle?.(false);
	confirmState.options = options;
	confirmState.open = true;
	return new Promise((resolve) => (settle = resolve));
}

export function answer(confirmed: boolean): void {
	confirmState.open = false;
	settle?.(confirmed);
	settle = null;
}
