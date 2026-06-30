import type { BotPlugin, PluginConfig } from './plugin/types'

export * from './core'
export * from './middleware'
export * from './plugin'
export * from './render'

export interface PluginOptions extends Record<string, any> {}

export function defineBotPlugin<TConfig extends PluginConfig = PluginConfig>(botPlugin: BotPlugin<TConfig>) {
	return botPlugin
}
