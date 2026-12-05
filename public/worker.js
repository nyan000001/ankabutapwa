var onjoin, onleave, onhear, online, offline;
class User {
	constructor(id, hash) {
		this.id = id;
		this.hash = hash;
		if(id === 0) {
			this.admin = true;
		}
	}
	post(action, ...args) {
		postMessage([action, [this.id], ...args]);
	}
}
class Users extends Array {
	static get [Symbol.species]() {
		return Users;
	}
	get(val, prop = 'id') {
		return this.find(user => user[prop] == val);
	}
	has(val, prop = 'id') {
		return this.some(user => user[prop] == val);
	}
	post(action, ...args) {
		postMessage([action, this.map(user => user.id), ...args]);
	}
}
for(const side of ['top', 'right', 'bottom', 'left', 'middle', '']) {
	User.prototype['send'+side] = Users.prototype['send'+side] = function (msg, msgid, color) {
		this.post('send', [].concat(msg).map(msg => [].concat(msg, msgid ?? [], color ?? []).slice(0, 3)), side || 'middle');
	}
	User.prototype['unsend'+side] = Users.prototype['unsend'+side] = function (msgids) {
		this.post('unsend', [].concat(msgids), side || 'middle');
	}
	User.prototype['clear'+side] = Users.prototype['clear'+side] = function () {
		this.post('clear', side? [side]: ['top', 'right', 'bottom', 'left', 'middle']);
	}
}
User.prototype.kick = Users.prototype.kick = function () {
	this.post('kick');
}
User.prototype.setcommands = Users.prototype.setcommands = function (commands) {
	this.post('setcommands', commands);
}
User.prototype.setcolors = Users.prototype.setcolors = function (colors) {
	this.post('setcolors', colors);
}
const users = new Users();
onmessage = ({ data:code }) => {
	importScripts(URL.createObjectURL(new Blob([code], { type:'application/javascript' })));
	onmessage = ({ data:[event, id, arg] }) => {
		let user = users.get(id);
		if(event == 'onjoin') {
			user = new User(id, arg);
			users.push(user);
			this.onjoin?.(user);
		} else if(!user) {
			console.warn(event+' failed: '+id+' not found');
		} else if(event == 'onleave') {
			users.splice(users.findIndex(user => user.id == id), 1);
			this.onleave?.(user, arg);
		} else if(event == 'onhear') {
			let cmd = '';
			let msg = arg;
			if(arg[0] == '/') {
				[cmd, msg = ''] = arg.slice(1).split(/ (.*)/);
			}
			this.onhear?.(user, cmd, msg);
		} else {
			this[event]?.(user);
		}
	}
};