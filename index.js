require('dotenv').config();
const express = require('express');
const app = express();
const webpush = require('web-push');
webpush.setVapidDetails('mailto:admin@example.com', process.env.PUBLIC_KEY, process.env.PRIVATE_KEY);
const subscriptions = new Map();
const notify = (title, body, arrs) => {
	const payload = JSON.stringify({ title, body });
	const options = { TTL:60 };
	for(const [sub, start, end, offset] of arrs) {
		const time = new Date(Date.now()-offset*60000);
		const mins = time.getUTCHours()*60 + time.getUTCMinutes();
		if(start < end && (mins < start || mins > end)) continue;
		if(start > end && mins < start && mins > end) continue;
		webpush.sendNotification(sub, payload, options).catch(error => {
			if(error.statusCode == 404 || error.statusCode == 410) {
				subscriptions.delete(sub.endpoint);
			}
		});
	}
};
const crypto = require('crypto');
const fs = require('fs');
fs.rmSync(__dirname+'/public/uploads', { recursive:true, force:true });
fs.mkdirSync(__dirname+'/public/uploads');
app.use('/uploads', express.static(__dirname+'/public/uploads', { setHeaders:res => res.set('Cache-Control', 'no-store') }));
const hashes = new Map();
const ghosts = new Map();
app.post('/left/:id', (req, res) => {
	ghosts.get(req.params.id)?.die?.('left');
	res.end();
});
app.use(express.static(__dirname+'/public'));
const server = require('http').createServer(app);
const io = require('socket.io')(server, { maxHttpBufferSize:20e6, connectionStateRecovery:{ maxDisconnectionDuration:60000, skipMiddlewares:true } });
const rooms = new Map([
	['lobby', {
		users:new Map(), password:'', colors:['#8e3ba5', '#6a3190', '#ffffff', '#ffffff', '#ffffff', '#000000', '#000000', '#000000', '#ffffff'], msgs:[], emit:function (action, userid, msg) {
			const socketid = this.users.get(userid);
			const ghost = ghosts.get(socketid);
			if(action == 'adduser') {
				io.to('lobby').emit('addmsgs', [...this.users.keys()].map(userid2 => [userid2, userid2]), 'right');
				const limit = Date.now() - 30000000;
				io.to(socketid).emit('addmsgs', this.msgs.filter(msg => msg[1] > limit).map(msg => [msg[0]]), 'middle');
				io.to('lobby').emit('addmsgs', [[userid+' has joined']], 'middle');
			} else if(action == 'removeuser') {
				io.to('lobby').emit('removemsgs', [[userid]], 'right');
				io.to('lobby').emit('addmsgs', [[userid+' has left']], 'middle');
			} else if(action == 'online') {
				io.to('lobby').emit('addmsgs', [[userid, userid]], 'right');
			} else if(action == 'offline') {
				io.to('lobby').emit('addmsgs', [['('+userid+')', userid]], 'right');
			} else if(action == 'hear') {
				const error = msg => io.to(socketid).emit('addmsgs', [[msg]], 'middle');
				if(msg.startsWith('/')) {
					const [cmd, ...args] = msg.split(' ');
					if(cmd == '/kick') {
						if(ghost.admin) {
							for(const userid2 of args) {
								const socketid2 = this.users.get(parseInt(userid2));
								const ghost2 = ghosts.get(socketid2);
								if(!ghost2) continue;
								ghost2.kick('kicked by '+userid);
							}
						} else {
							error('only admins can kick');
						}
					} else if(cmd == '/pm') {
						const userid2 = parseInt(args.shift());
						const socketid2 = this.users.get(userid2);
						if(socketid2) {
							const msg = args.join(' ');
							io.to(socketid).emit('addmsgs', [['[/[*(to '+userid2+') '+userid+'*]: '+msg+'/]']], 'middle');
							io.to(socketid2).emit('addmsgs', [['[/[*(to you) '+userid+'*]: '+msg+'/]']], 'middle');
						} else {
							error('no such user');
						}
					} else {
						error('invalid command');
					}
				} else {
					msg = '[*'+userid+'*]: '+msg;
					io.to('lobby').emit('addmsgs', [[msg]], 'middle');
					this.msgs.push([msg, Date.now()]);
					if(this.msgs.length > 10) {
						this.msgs.shift();
					}
				}
			}
		}
	}], ['questions', {
		users:new Map(), password:'', colors:['#f947a2', '#f947a2', '#ffffff', '#ffdd00', '#ffdd00', '#000000', '#2da1cb', '#2da1cb', '#ffffff'], threads:[['what did you do today?'], ['what are you reading?'], ['share a song'], ['what do you want to learn?']], emit:function (action, userid, ...args) {
			const socketid = this.users.get(userid);
			const ghost = ghosts.get(socketid);
			const ask = index => {
				if(ghost.index != undefined) {
					io.to(socketid).emit('clear', ['top', 'middle']);
				}
				ghost.index = index < 0? this.threads.length - 1: index % this.threads.length;
				const thread = this.threads[ghost.index];
				io.to(socketid).emit('addmsgs', [[thread[0], 'question']], 'top');
				io.to(socketid).emit('addmsgs', thread.slice(1).map(answer => [answer]), 'middle');
			}
			if(action == 'adduser') {
				ask(Math.random()*this.threads.length|0);
				io.to(socketid).emit('setcommands', ['/previous', '/next', '/ask']);
			} else if(action == 'hear') {
				let msg = args[0];
				if(msg.startsWith('/')) {
					const [cmd, ...args] = msg.split(' ');
					if(cmd == '/next') {
						ask(ghost.index+1);
					} else if(cmd == '/previous') {
						ask(ghost.index-1);
					} else if(cmd == '/ask') {
						const index = this.threads.length;
						if(index > 10000) return;
						const question = args.join(' ').slice(0, 5000);
						if(!question) return;
						this.threads[index] = [question];
						ask(index);
					} else {
						io.to(socketid).emit('addmsgs', [['invalid command']], 'middle');
					}
				} else {
					const thread = this.threads[ghost.index];
					if(thread.length > 1000) {
						thread.length = 1;
					}
					msg = thread.length+' '+msg.slice(0, 5000);
					thread.push(msg);
					io.to(socketid).emit('addmsgs', [[msg]], 'middle');
				}
			}
		}
	}]
]);
io.on('connection', socket => {
	let roomname = 'lobby';
	try {
		const query = new URL(socket.handshake.headers.referer).search.slice(1);
		if(query) roomname = decodeURIComponent(query);
	} catch {}
	let room = rooms.get(roomname);
	let ghost;
	if(socket.recovered) {
		ghost = ghosts.get(socket.id);
		if(ghost) {
			clearTimeout(ghost.timeout);
		} else { // users aren't supposed to reconnect after the server has given up on them
			socket.leave(roomname);
			socket.disconnect();
			return;
		}
	} else {
		socket.emit('hi', [...rooms].map(([roomname, room]) =>
			[roomname, { count:room.users.size, colors:room.colors, locked:Boolean(room.password) }]
		), process.env.PUBLIC_KEY);
		const ip = socket.handshake.headers['x-forwarded-for']?.split(',').pop().trim() || socket.handshake.address;
		let hash = hashes.get(ip);
		if(!hash) {
			const takenhashes = new Set(hashes.values());
			do hash = crypto.randomBytes(16).toString('base64url');
			while(takenhashes.has(hash));
			hashes.set(ip, hash);
		}
		ghost = {
			hash,
			id:socket.id,
			die:() => {
				clearTimeout(ghost.timeout);
				ghosts.delete(ghost.id);
			}
		}
		ghosts.set(socket.id, ghost);
	}
	ghost.socket = socket;
	socket.once('disconnect', reason => {
		if(!ghosts.has(ghost.id)) return;
		if(room && ghost.userid) {
			room.emit('offline', ghost.userid);
		}
		ghost.timeout = setTimeout(() => ghost.die(reason), 60000);
	});
	if(ghost.userid == undefined) {
		socket.on('join', password => {
			socket.removeAllListeners('join');
			room = rooms.get(roomname);
			if(room) {
				if(room.password && password != room.password) {
					socket.emit('kick', 'wrong password');
					return;
				}
				let userid = 1;
				while(room.users.has(userid)) {
					userid++;
				}
				ghost.userid = userid;
				room.users.set(userid, ghost.id);
				ghost.die = reason => {
					clearTimeout(ghost.timeout);
					room.emit('removeuser', userid, reason);
					room.users.delete(userid);
					io.emit('setcount', roomname, room.users.size);
					ghost.socket?.leave(roomname);
					ghosts.delete(ghost.id);
				}
				ghost.kick = reason => {
					io.to(ghost.id).emit('kick', reason);
					ghost.socket?.removeAllListeners('say');
					ghost.die(reason);
				}
				socket.emit('join', null);
				socket.join(roomname);
				room.emit('adduser', userid, ghost.hash);
				io.emit('setcount', roomname, room.users.size);
				listen();
				return;
			}
			if(roomname.length > 50 || rooms.size >= 100) {
				socket.emit('kick', 'cannot create more rooms');
				return;
			}
			ghost.userid = 0;
			const colors = [];
			const color = dark => [(Math.random()*64+(dark? 0: 192))|0, (Math.random()*54+(dark? 0: 192))|0, (Math.random()*64+(dark? 45: 192))|0];
			for (let i = 0; i < 3; i++) {
				const dark = Math.random() < 0.3;
				const triplet = [color(dark), color(dark), color(!dark)];
				colors.push(...triplet.map(rgb => '#'+rgb.map(channel => channel.toString(16).padStart(2, '0')).join('')));
			}
			socket.emit('join', ghost.hash, colors);
			room = { users:new Map([[0, socket.id]]), password:'', colors, emit:(...args) => io.to(socket.id).emit(...args) };
			rooms.set(roomname, room);
			io.emit('addroom', roomname, { count:1, locked:false, colors:room.colors });
			notify('new room', roomname, [...subscriptions.values()]);
			ghost.die = () => {
				clearTimeout(ghost.timeout);
				room.users.delete(0);
				for(const socketid of room.users.values()) {
					ghosts.get(socketid)?.kick?.('admin has disconnected');
				}
				rooms.delete(roomname);
				io.emit('removeroom', roomname);
				ghosts.delete(ghost.id);
			};
			socket.join(roomname);
			listen();
		});
	} else if(room) {
		if(ghost.userid) {
			room.emit('online', ghost.userid);
		}
		listen();
	}
	function listen() {
		if(ghost.userid > 0) {
			socket.on('say', msg => {
				if(typeof msg != 'string') return;
				room.emit('hear', ghost.userid,  msg.slice(0, 100000));
			});
			return;
		}
		socket.on('kick', userids => {
			if(!Array.isArray(userids)) return;
			for(const userid of userids) {
				ghosts.get(room.users.get(userid))?.kick?.('kicked');
			}
		});
		socket.on('send', (userids, msgs, side) => {
			if(!Array.isArray(userids)) return;
			for(const userid of userids) {
				io.to(room.users.get(userid)).emit('addmsgs', msgs, side);
			}
		});
		socket.on('unsend', (userids, msgids, side) => {
			if(!Array.isArray(userids)) return;
			for(const userid of userids) {
				io.to(room.users.get(userid)).emit('removemsgs', msgids, side);
			}
		});
		socket.on('clear', (userids, sides) => {
			if(!Array.isArray(userids)) return;
			for(const userid of userids) {
				io.to(room.users.get(userid)).emit('clear', sides);
			}
		});
		socket.on('setcommands', (userids, commands) => {
			if(!Array.isArray(userids)) return;
			for(const userid of userids) {
				io.to(room.users.get(userid)).emit('setcommands', commands);
			}
		});
		socket.on('setcolors', colors => {
			if(!Array.isArray(colors) || colors.length != 9) return;
			room.colors = colors;
			io.emit('setcolors', roomname, colors);
		});
		socket.on('setpassword', password => {
			if(typeof password != 'string' || password.length > 100000) return;
			room.password = password;
			io.emit('setlock', roomname, Boolean(password));
		});
	}
	const sendfilenames = () => {
		const path = __dirname + '/public/uploads/'+ghost.hash;
		socket.emit('getfilenames', fs.existsSync(path)? fs.readdirSync(path).map(name => ghost.hash+'/'+name): []);
	}
	socket.on('getfilenames', sendfilenames);
	socket.on('upload', arrayBuffers => {
		if(!ghost.admin) {
			socket.emit('error', 'log in to send images');
			return;
		}
		if(!Array.isArray(arrayBuffers)) return;
		const path = __dirname+'/public/uploads/';
		fs.mkdirSync(path+ghost.hash, { recursive: true });
		const files = [];
		for(const buffer of arrayBuffers) {
			if(!Buffer.isBuffer(buffer)) continue;
			const header = buffer.toString('latin1', 0, 12);
			const extension =
				header.startsWith('\xFF\xD8\xFF') ? 'jpg' :
				header.startsWith('\x89PNG\r\n\x1A\n') ? 'png' :
				header.startsWith('GIF87a') || header.startsWith('GIF89a') ? 'gif' :
				header.startsWith('RIFF') && header.slice(8) == 'WEBP' ? 'webp' :
				null;
			if(!extension) continue;
			const filename = ghost.hash+'/'+crypto.createHash('sha256').update(buffer).digest('base64url')+'.'+extension;
			fs.writeFileSync(path+filename, buffer);
			files.push(path+filename);
		}
		sendfilenames();
		if(files.length) {
			setTimeout(() => files.forEach(file => fs.rmSync(file, { force: true })), 24*60*60*1000);
		}
	});
	socket.on('delete', filename => {
		if(typeof filename != 'string') return;
		const match = filename.match(/^([\w-]+)\/([\w-]+)\.([\w-]+)$/);
		if(!match) return;
		if(match[1] != ghost.hash) return;
		fs.rm(__dirname+'/public/uploads/'+filename, { force:true }, error => {
			if(error) {
				socket.emit('error', error.message);
			} else {
				if(ghost.userid == undefined) {
					socket.emit('delete', match[2]);
				} else {
					io.to(roomname).emit('delete', match[2]);
				}
			}
		});
	});
	socket.on('subscribe', (sub, start, end, offset) => {
		if(typeof sub?.endpoint != 'string') return;
		if(typeof start != 'string' || typeof end != 'string') return;
		if(typeof offset != 'number' || !Number.isFinite(offset)) return;
		if(!URL.canParse(sub.endpoint)) return;
		const host = new URL(sub.endpoint).hostname;
		if(!['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'notify.windows.com', 'push.apple.com'].
			some(allowed => host == allowed || host.endsWith('.'+allowed))) return;
		const convert = time => {
			const [h, min] = time.split(':').map(Number);
			return h*60+min;
		}
		const arr = [sub, convert(start), convert(end), offset];
		if(!subscriptions.has(sub.endpoint)) {
			notify('test', 'boo!', [arr]);
		}
		subscriptions.set(sub.endpoint, arr);
	});
	socket.on('unsubscribe', endpoint => {
		subscriptions.delete(endpoint);
	});
	socket.on('login', password => {
		if(process.env.PASSWORD && password == process.env.PASSWORD) {
			ghost.admin = true;
			socket.emit('login');
		} else {
			socket.emit('error', 'invalid password');
		}
	});
});
server.listen(process.env.PORT || 8080);
