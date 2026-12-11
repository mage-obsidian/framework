declare module "readline-sync" {
    interface KeyInSelectOptions {
        cancel?: string | boolean;
        guide?: boolean;
        [key: string]: unknown;
    }

    interface QuestionOptions {
        defaultInput?: string;
        [key: string]: unknown;
    }

    const readlineSync: {
        keyInSelect(
            items: readonly string[],
            query?: unknown,
            options?: KeyInSelectOptions,
        ): number;
        question(query?: unknown, options?: QuestionOptions): string;
    };

    export default readlineSync;
}
