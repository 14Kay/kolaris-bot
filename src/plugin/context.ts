import { segment } from '@14kay/icqq-plus'
import Koa from 'koa'
import koaBodyParser from 'koa-bodyparser'
import KoaRouter from 'koa-router'
import * as nodeCron from 'node-cron'
import WebSocket, { WebSocketServer } from 'ws'
import type { DatabaseOptions } from 'classic-level'
import type { Server as HttpServer } from 'node:http'
import type { ScheduledTask } from 'node-cron'
import type { ClientOptions, ServerOptions } from 'ws'
import { MessageRouter } from './../middleware/router'
import { PluginError } from './../utils'
import { Database } from './leveldb'
import type { Kolaris } from './../core'
import type { Disposable, PluginScope } from './scope'
import type { PluginConfig } from './types'

export interface PluginContextOptions<TConfig extends PluginConfig = PluginConfig> {
	bot: Kolaris
	name: string
	config: TConfig
	scope: PluginScope
}

export interface ScopedWebSocketServer {
	connections: Set<WebSocket>
	onConnection: (handler: (socket: WebSocket, request: any) => any) => Disposable
	broadcast: (data: WebSocket.Data) => void
	broadcastJson: (data: unknown) => void
	close: () => Promise<void>
}

export interface PluginContext<TConfig extends PluginConfig = PluginConfig> {
	name: string
	config: TConfig
	bot: Kolaris
	client: Kolaris
	logger: Kolaris['logger']
	scope: PluginScope
	signal: AbortSignal
	segment: typeof segment
	message: MessageRouter
	on: {
		groupMessage: (handler: (event: any) => any) => Disposable
		privateMessage: (handler: (event: any) => any) => Disposable
		message: (handler: (event: any) => any) => Disposable
	}
	command: (name: string | string[]) => ReturnType<MessageRouter['command']>
	groupCommand: (name: string | string[]) => ReturnType<MessageRouter['command']>
	privateCommand: (name: string | string[]) => ReturnType<MessageRouter['command']>
	cron: (expression: string, handler: () => any) => ScheduledTask
	timeout: PluginScope['timeout']
	interval: PluginScope['interval']
	dispose: (handler: () => any, label?: string) => Disposable
	http: {
		server: (port: number, handler: (router: KoaRouter) => any) => HttpServer
	}
	ws: {
		server: (port: number, options?: Partial<ServerOptions>) => ScopedWebSocketServer
		client: (url: string, options?: ClientOptions) => WebSocket
	}
	db: {
		level: <T = Record<string, string>>(location: string, options?: DatabaseOptions<keyof T, T[keyof T]>) => Database<T>
	}
	render: Kolaris['render']
}

export function createPluginContext<TConfig extends PluginConfig>(options: PluginContextOptions<TConfig>): PluginContext<TConfig> {
	const { bot, config, name, scope } = options
	const message = new MessageRouter({ bot, scope, config, logger: bot.logger })
	const dbMap = new Map<string, Database<any>>()
	const httpServers = new Map<number, HttpServer>()
	const wsServers = new Map<number, ScopedWebSocketServer>()

	const ctx: PluginContext<TConfig> = {
		name,
		config,
		bot,
		client: bot,
		logger: bot.logger,
		scope,
		signal: scope.signal,
		segment,
		message,
		on: {
			groupMessage: handler => message.group().use(handler),
			privateMessage: handler => message.private().use(handler),
			message: handler => message.all().use(handler),
		},
		command: command => message.command(command),
		groupCommand: command => message.group().command(command),
		privateCommand: command => message.private().command(command),
		cron: (expression, handler) => {
			if (!nodeCron.validate(expression))
				throw new PluginError(name, '无效的 cron 表达式')
			const task = nodeCron.schedule(expression, handler)
			scope.add(() => {
				const anyTask = task as any
				if (typeof anyTask.destroy === 'function')
					anyTask.destroy()
				else
					task.stop()
			}, `cron:${expression}`)
			return task
		},
		timeout: scope.timeout.bind(scope),
		interval: scope.interval.bind(scope),
		dispose: (handler, label) => scope.add(handler, label),
		http: {
			server: (port, handler) => {
				if (httpServers.has(port))
					throw new PluginError(name, `HTTP服务已在端口 ${port} 运行`)
				const app = new Koa()
				const router = new KoaRouter()
				app.use(koaBodyParser())
				handler(router)
				app.use(router.routes())
				app.use(router.allowedMethods())
				const server = app.listen(port, () => bot.logger.info(`KolarisPlugin - HTTP服务`, `HTTP服务已启动，端口：${port}`))
				httpServers.set(port, server)
				scope.add(() => new Promise<void>((resolve) => {
					server.close((error) => {
						httpServers.delete(port)
						if (error)
							bot.logger.error(`KolarisPlugin - HTTP服务`, `HTTP服务关闭失败，端口：${port}: ${error.message}`)
						else
							bot.logger.info(`KolarisPlugin - HTTP服务`, `HTTP服务已关闭，端口：${port}`)
						resolve()
					})
				}), `http:${port}`)
				return server
			},
		},
		ws: {
			server: (port, serverOptions) => {
				if (wsServers.has(port))
					throw new PluginError(name, `WebSocket服务已在端口 ${port} 运行`)
				const wss = new WebSocketServer({ port, ...serverOptions })
				const connections = new Set<WebSocket>()
				const handlers = new Set<(socket: WebSocket, request: any) => any>()
				const connectionListener = (socket: WebSocket, request: any) => {
					connections.add(socket)
					bot.logger.info(`KolarisPlugin - WebSocket`, `新连接建立，端口：${port}`)
					socket.once('close', () => connections.delete(socket))
					for (const handler of handlers)
						handler(socket, request)
				}
				wss.on('connection', connectionListener)
				wss.on('error', error => bot.logger.error(`KolarisPlugin - WebSocket`, `端口：${port} 的WebSocket服务发生错误：${error.message}`))
				wss.on('listening', () => bot.logger.info(`KolarisPlugin - WebSocket服务`, `WebSocket服务已启动，端口：${port}`))

				const resource: ScopedWebSocketServer = {
					connections,
					onConnection: (handler) => {
						handlers.add(handler)
						return scope.add(() => {
							handlers.delete(handler)
						}, `ws:${port}:connection-handler`)
					},
					broadcast: data => connections.forEach((socket) => {
						if (socket.readyState === WebSocket.OPEN)
							socket.send(data)
					}),
					broadcastJson: data => resource.broadcast(JSON.stringify(data)),
					close: () => closeWebSocketServer(wss, connections, port, bot),
				}
				wsServers.set(port, resource)
				scope.add(async () => {
					wsServers.delete(port)
					wss.off('connection', connectionListener)
					await resource.close()
				}, `ws-server:${port}`)
				return resource
			},
			client: (url, clientOptions) => {
				const socket = new WebSocket(url, clientOptions)
				scope.add(() => closeWebSocket(socket), `ws-client:${url}`)
				return socket
			},
		},
		db: {
			level: <T = Record<string, string>>(location: string, dbOptions?: DatabaseOptions<keyof T, T[keyof T]>) => {
				if (dbMap.has(location))
					throw new PluginError(name, `数据库${location}已存在`)
				const db = new Database<T>(location, dbOptions)
				dbMap.set(location, db)
				scope.add(async () => {
					await db.close()
					dbMap.delete(location)
				}, `leveldb:${location}`)
				return db
			},
		},
		render: bot.render,
	}

	return ctx
}

async function closeWebSocketServer(wss: WebSocketServer, connections: Set<WebSocket>, port: number, bot: Kolaris) {
	await new Promise<void>((resolve) => {
		wss.close((error) => {
			if (error)
				bot.logger.error(`KolarisPlugin - WebSocket服务`, `WebSocket服务关闭失败，端口：${port}: ${error.message}`)
			resolve()
		})
	})
	await Promise.all([...connections].map(socket => closeWebSocket(socket)))
	connections.clear()
}

async function closeWebSocket(socket: WebSocket) {
	if (socket.readyState === WebSocket.CLOSED)
		return
	if (socket.readyState === WebSocket.CLOSING) {
		socket.terminate()
		return
	}
	await new Promise<void>((resolve) => {
		const timer = setTimeout(() => {
			socket.terminate()
			resolve()
		}, 3000)
		socket.once('close', () => {
			clearTimeout(timer)
			resolve()
		})
		socket.close(1001, 'plugin unloaded')
	})
}
