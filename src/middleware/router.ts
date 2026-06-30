import { segment } from '@14kay/icqq-plus'
import minimist from 'minimist'
import type { GroupMessageEvent, ImageElem, MessageElem, PrivateMessageEvent, Sendable } from '@14kay/icqq-plus'
import type { ParsedArgs } from 'minimist'
import type { Buffer } from 'node:buffer'
import { getTargetType } from './../utils'
import { compose } from './compose'
import type { Kolaris } from './../core'
import type { PluginScope } from './../plugin/scope'
import type { PluginConfig } from './../plugin/types'
import type { HtmlRenderOptions } from './../render'
import type { TMiddleware } from './middleware'

export type MessageEvent = GroupMessageEvent | PrivateMessageEvent
export type RouteKind = 'group' | 'private'

export interface RouteResult {
	text?: string
	args?: ParsedArgs
	match?: RegExpMatchArray
	imageList?: ImageElem[]
	type?: Record<string, MessageElem[]>
}

export type EnhancedMessageEvent<T extends MessageEvent = MessageEvent> = T & {
	rawEvent: T
	text: string
	results: RouteResult
	reply: (content: Sendable, quote?: boolean) => any
	replyImage: (buffer: Buffer, quote?: boolean) => any
	replyHtml: (html: string, options?: HtmlRenderOptions & { quote?: boolean }, quote?: boolean) => Promise<any>
}

type Predicate = (event: EnhancedMessageEvent) => boolean | Promise<boolean>
type RouteHandler = (event: EnhancedMessageEvent, next: () => Promise<any>) => any

interface MessageRouterOptions {
	bot: Kolaris
	scope: PluginScope
	config: PluginConfig
	logger?: any
}

export class MessageRouter {
	constructor(private readonly options: MessageRouterOptions) {}

	group() {
		return new MessageRoute(this.options).group()
	}

	private() {
		return new MessageRoute(this.options).private()
	}

	all() {
		return new MessageRoute(this.options)
	}

	command(name: string | string[]) {
		return this.all().command(name)
	}

	groupId(group: number | number[]) {
		return this.all().groupId(group)
	}

	sender(uin: number | number[]) {
		return this.all().sender(uin)
	}

	equal(text: string | string[]) {
		return this.all().equal(text)
	}

	startsWith(prefix: string | string[]) {
		return this.all().startsWith(prefix)
	}

	text(pattern?: RegExp | string) {
		return this.all().text(pattern)
	}

	type(types: MessageElem['type'] | MessageElem['type'][]) {
		return this.all().type(types)
	}

	some(types: MessageElem['type'] | MessageElem['type'][]) {
		return this.all().some(types)
	}

	images() {
		return this.all().images()
	}
}

export class MessageRoute {
	private readonly kinds = new Set<RouteKind>()
	private readonly predicates: Predicate[] = []

	constructor(private readonly options: MessageRouterOptions) {}

	group() {
		this.kinds.add('group')
		return this
	}

	private() {
		this.kinds.add('private')
		return this
	}

	where(predicate: Predicate) {
		this.predicates.push(predicate)
		return this
	}

	sender(uin: number | number[]) {
		const uins = Array.isArray(uin) ? uin : [uin]
		return this.where(event => uins.includes(event.sender.user_id))
	}

	groupId(group: number | number[]) {
		const groups = Array.isArray(group) ? group : [group]
		return this.group().where(event => event.message_type === 'group' && groups.includes((event as GroupMessageEvent).group_id))
	}

	equal(text: string | string[]) {
		const texts = Array.isArray(text) ? text : [text]
		return this.where(event => texts.includes(event.text))
	}

	startsWith(prefix: string | string[]) {
		const prefixes = Array.isArray(prefix) ? prefix : [prefix]
		return this.where((event) => {
			const matched = prefixes.find(prefix => event.text.startsWith(prefix))
			if (!matched)
				return false
			event.results.text = event.text.slice(matched.length).trim()
			return true
		})
	}

	text(pattern?: RegExp | string) {
		if (!pattern)
			return this.where(event => event.text.length > 0)
		if (typeof pattern === 'string')
			return this.equal(pattern)
		return this.where((event) => {
			const match = event.text.match(pattern)
			if (!match)
				return false
			event.results.match = match
			return true
		})
	}

	command(name: string | string[]) {
		const names = Array.isArray(name) ? name : [name]
		return this.where((event) => {
			const prefix = this.options.config.prefix || ''
			const args = minimist(event.text.split(/\s+/).filter(Boolean))
			const command = String(args._[0] || '')
			const matched = names.some((name) => {
				const normalized = name.startsWith(prefix) ? name : `${prefix}${name}`
				return command === name || command === normalized
			})
			if (!matched)
				return false
			event.results.args = args
			return true
		})
	}

	type(types: MessageElem['type'] | MessageElem['type'][]) {
		const expected = Array.isArray(types) ? types : [types]
		return this.where((event) => {
			const messageTypes = event.message.map(elem => elem.type)
			const passed = messageTypes.every(type => expected.includes(type)) && expected.every(type => messageTypes.includes(type))
			if (!passed)
				return false
			event.results.type = this.groupByType(event.message, expected)
			return true
		})
	}

	some(types: MessageElem['type'] | MessageElem['type'][]) {
		const expected = Array.isArray(types) ? types : [types]
		return this.where((event) => {
			const passed = expected.every(type => event.message.some(elem => elem.type === type))
			if (!passed)
				return false
			event.results.type = this.groupByType(event.message, expected)
			return true
		})
	}

	images() {
		return this.where((event) => {
			event.results.imageList = getTargetType(event.message, 'image')
			return true
		})
	}

	use(...handlers: RouteHandler[]) {
		const kinds = this.kinds.size > 0 ? [...this.kinds] : ['group', 'private'] as RouteKind[]
		const middleware: TMiddleware<EnhancedMessageEvent>[] = handlers.map(handler => (event, next) => handler(event, next))
		const run = compose(middleware)

		const disposers = kinds.map((kind) => {
			const listener = async (rawEvent: MessageEvent) => {
				if (!this.isAllowed(rawEvent))
					return
				const event = this.createEvent(rawEvent)
				try {
					for (const predicate of this.predicates) {
						if (!(await predicate(event)))
							return
					}
					await run(event)
				} catch (error: any) {
					this.options.logger?.warn?.(error?.name || 'MessageRouter')
					this.options.logger?.warn?.(error?.message || String(error))
				}
			}
			return this.options.scope.on(this.options.bot as any, `message.${kind}`, listener, `message-route:${kind}`)
		})

		return this.options.scope.add(async () => {
			await Promise.all(disposers.map(disposer => disposer.dispose()))
		}, 'message-route')
	}

	private createEvent<T extends MessageEvent>(rawEvent: T): EnhancedMessageEvent<T> {
		const text = getTargetType(rawEvent.message, 'text').map(elem => elem.text.trim()).join('')
		const results: RouteResult = { text }
		const quoteDefault = this.options.config.quote
		const reply = (content: Sendable, quote?: boolean) => {
			const shouldQuote = quote !== undefined ? quote : quoteDefault
			if (rawEvent.message_type === 'group') {
				const event = rawEvent as GroupMessageEvent
				return event.group.sendMsg(content, shouldQuote ? event : undefined)
			}
			return (rawEvent as PrivateMessageEvent).reply(content, shouldQuote)
		}
		const enhanced = rawEvent as EnhancedMessageEvent<T>
		enhanced.rawEvent = rawEvent
		enhanced.text = text
		enhanced.results = results
		enhanced.reply = reply
		enhanced.replyImage = (buffer, quote) => reply(segment.image(buffer), quote)
		enhanced.replyHtml = async (html, options = {}, quote) => {
			const image = await this.options.bot.htmlToImageSegment(html, options)
			return reply(image, quote ?? options.quote)
		}
		return enhanced
	}

	private isAllowed(event: MessageEvent) {
		if (this.isMaster(event.sender.user_id))
			return true
		if (this.options.config.blackUsers?.includes(event.sender.user_id))
			return false
		if (event.message_type === 'group' && this.options.config.blackGroups?.includes((event as GroupMessageEvent).group_id))
			return false
		return true
	}

	private isMaster(userId: number) {
		const masters = this.options.bot.kolarisConfig.master
		if (!masters)
			return false
		return Array.isArray(masters) ? masters.includes(userId) : masters === userId
	}

	private groupByType(messages: MessageElem[], types: MessageElem['type'][]) {
		const grouped: Record<string, MessageElem[]> = {}
		for (const message of messages) {
			if (!types.includes(message.type))
				continue
			grouped[message.type] ||= []
			grouped[message.type].push(message)
		}
		return grouped
	}
}
