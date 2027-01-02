// Sight Aria2 路径与测试环境变量集中定义。
'use strict';

let CONF_DIR = getenv('SIGHT_ARIA2_DIR') || '/etc/sight-aria2';
let RUN_DIR = getenv('SIGHT_ARIA2_RUN_DIR') || '/var/run/sight-aria2';

return {
	MOCK_MODE: getenv('SIGHT_ARIA2_MOCK') == '1',
	CONF_DIR,
	CONF_FILE: CONF_DIR + '/config.json',
	SESSION_FILE: CONF_DIR + '/aria2.session',
	TRACKERS_FILE: CONF_DIR + '/trackers.txt',
	DHT_FILE: CONF_DIR + '/dht.dat',
	DHT6_FILE: CONF_DIR + '/dht6.dat',
	LOCK_FILE: CONF_DIR + '/.lock',
	RUN_DIR,
	ARIA2_CONF: RUN_DIR + '/aria2.conf',
	CRON_FILE: getenv('SIGHT_ARIA2_CRON_FILE') || '/etc/crontabs/root',
	INIT_SCRIPT: getenv('SIGHT_ARIA2_INIT_SCRIPT') || '/etc/init.d/sight-aria2',
	ARIA2_BIN: getenv('SIGHT_ARIA2_BIN') || '',
	RPC_URL_OVERRIDE: getenv('SIGHT_ARIA2_RPC_URL') || '',
	HOMEPROXY_CONF: getenv('SIGHT_HOMEPROXY_CONF') || '/etc/sight-homeproxy/config.json',
	CA_CERT_FILE: getenv('SIGHT_ARIA2_CA_CERT') || '/etc/ssl/certs/ca-certificates.crt',
};
