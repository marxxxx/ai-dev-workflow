// A minimal forwarding proxy for proxy-env.sh: CONNECT tunnels (HTTPS) and absolute-URI requests (plain HTTP,
// e.g. apt). It logs one line per request ("CONNECT host:port" / "GET http://..."), the evidence of what went
// through it. Listens on port 3128.
import { createServer, request } from 'node:http';
import { connect } from 'node:net';

const server = createServer((req, res) => {
  console.log(`${req.method} ${req.url}`);
  let target;
  try {
    target = new URL(req.url);
  } catch {
    res.writeHead(400).end('absolute URI required\n');
    return;
  }
  const upstream = request(target, { method: req.method, headers: req.headers }, (answer) => {
    res.writeHead(answer.statusCode ?? 502, answer.headers);
    answer.pipe(res);
  });
  upstream.on('error', (error) => {
    console.log(`ERROR ${req.url}: ${error.message}`);
    if (!res.headersSent) res.writeHead(502);
    res.end();
  });
  req.pipe(upstream);
});

server.on('connect', (req, client, head) => {
  console.log(`CONNECT ${req.url}`);
  const [host, port] = req.url.split(':');
  const upstream = connect(Number(port) || 443, host, () => {
    client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    upstream.write(head);
    upstream.pipe(client);
    client.pipe(upstream);
  });
  const close = () => { upstream.destroy(); client.destroy(); };
  upstream.on('error', (error) => { console.log(`ERROR CONNECT ${req.url}: ${error.message}`); close(); });
  client.on('error', close);
});

server.listen(3128, () => console.log('forward-proxy listening on 3128'));
