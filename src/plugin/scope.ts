import type { EventEmitter } from 'node:events'

export type MaybePromise<T> = T | Promise<T>
export type DisposeFn = () => MaybePromise<void>

export interface Disposable {
	dispose: DisposeFn
}

export type DisposableLike = DisposeFn | Disposable

interface ScopeDisposer {
	label?: string
	dispose: DisposeFn
	disposed: boolean
}

export interface PluginScopeOptions {
	name?: string
	logger?: {
		warn?: (...args: any[]) => void
		error?: (...args: any[]) => void
	}
}

export class PluginScope implements Disposable {
	private readonly abortController = new AbortController()
	private readonly disposers: ScopeDisposer[] = []
	private closed = false

	constructor(private readonly options: PluginScopeOptions = {}) {}

	get signal() {
		return this.abortController.signal
	}

	get isClosed() {
		return this.closed
	}

	add(disposable: DisposableLike, label?: string): Disposable {
		const entry: ScopeDisposer = {
			label,
			disposed: false,
			dispose: typeof disposable === 'function'
				? disposable
				: () => disposable.dispose(),
		}

		this.disposers.push(entry)

		return {
			dispose: async () => {
				await this.runDisposer(entry)
			},
		}
	}

	on<T extends EventEmitter>(target: T, event: string | symbol, listener: (...args: any[]) => void, label?: string): Disposable {
		target.on(event, listener)
		return this.add(() => {
			const anyTarget = target as any
			if (typeof anyTarget.offTrap === 'function') {
				anyTarget.offTrap(event, listener)
				return
			}
			if (typeof anyTarget.off === 'function') {
				anyTarget.off(event, listener)
				return
			}
			if (typeof anyTarget.removeListener === 'function') {
				anyTarget.removeListener(event, listener)
			}
		}, label ?? `listener:${String(event)}`)
	}

	timeout(callback: () => void, ms: number, label?: string) {
		const timer = setTimeout(callback, ms)
		this.add(() => clearTimeout(timer), label ?? 'timeout')
		return timer
	}

	interval(callback: () => void, ms: number, label?: string) {
		const timer = setInterval(callback, ms)
		this.add(() => clearInterval(timer), label ?? 'interval')
		return timer
	}

	async dispose() {
		await this.close()
	}

	async close() {
		if (this.closed)
			return
		this.closed = true

		if (!this.abortController.signal.aborted)
			this.abortController.abort()

		const errors: unknown[] = []
		for (const entry of [...this.disposers].reverse()) {
			try {
				await this.runDisposer(entry)
			} catch (error) {
				errors.push(error)
				this.options.logger?.error?.(
					`KolarisPlugin - 资源清理失败${entry.label ? ` (${entry.label})` : ''}`,
					error,
				)
			}
		}
		this.disposers.length = 0

		if (errors.length > 0) {
			this.options.logger?.warn?.(`KolarisPlugin - 插件 ${this.options.name || 'unknown'} 清理完成，但存在 ${errors.length} 个错误`)
		}
	}

	private async runDisposer(entry: ScopeDisposer) {
		if (entry.disposed)
			return
		entry.disposed = true
		await entry.dispose()
	}
}
