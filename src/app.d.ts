// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
	namespace App {
		// interface Error {}
		// interface Locals {}
		interface PageData {
			/** Project selected in the sidebar (set by the root layout load). */
			currentProjectId?: string | null;
			/** What this installation can do (set by the root layout load). */
			capabilities?: import('$lib/settings').Capabilities;
			/** What has been spent, and the cap (set by the root layout load). */
			spending?: import('$lib/spending').SpendingSummary;
		}
		// interface PageState {}
		// interface Platform {}
	}
}

export {};
