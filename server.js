const http = require('http');
const fs = require('fs');
const path = require('path');
const url = require('url');

const PORT = 3000;
const TIMELINE_DIR = path.join(__dirname, 'ppt_timeline');
const COMMENTS_FILE = path.join(__dirname, 'comments.json');
const FILES_JS_PATH = path.join(__dirname, 'files.js');

// Helper: read and parse HTML title
function getHtmlTitle(filePath) {
  try {
    const content = fs.readFileSync(filePath, 'utf8');
    const match = content.match(/<title>([\s\S]*?)<\/title>/i);
    if (match && match[1]) {
      return match[1].trim();
    }
  } catch (err) {
    console.error(`Error reading title from ${filePath}:`, err);
  }
  return path.basename(filePath, '.html');
}

// Helper: scan directory and generate file list
function scanTimelineFiles() {
  if (!fs.existsSync(TIMELINE_DIR)) {
    fs.mkdirSync(TIMELINE_DIR, { recursive: true });
  }

  const files = fs.readdirSync(TIMELINE_DIR);
  const htmlFiles = files
    .filter(file => file.endsWith('.html'))
    .map(file => {
      const filePath = path.join(TIMELINE_DIR, file);
      const title = getHtmlTitle(filePath);
      return {
        filename: file,
        title: title,
        path: `ppt_timeline/${file}`
      };
    });

  // Also update the static files.js file for offline use
  const filesJsContent = `// This file is auto-generated and serves as an offline fallback list of timeline pages.\nwindow.TIMELINE_FILES = ${JSON.stringify(htmlFiles, null, 2)};\n`;
  try {
    fs.writeFileSync(FILES_JS_PATH, filesJsContent, 'utf8');
  } catch (err) {
    console.error('Error writing files.js:', err);
  }

  return htmlFiles;
}

// Helper: read comments database
function readComments() {
  if (!fs.existsSync(COMMENTS_FILE)) {
    fs.writeFileSync(COMMENTS_FILE, JSON.stringify({}), 'utf8');
    return {};
  }
  try {
    const data = fs.readFileSync(COMMENTS_FILE, 'utf8');
    return JSON.parse(data);
  } catch (err) {
    console.error('Error reading comments.json:', err);
    return {};
  }
}

// Helper: write comments database
function writeComments(comments) {
  try {
    fs.writeFileSync(COMMENTS_FILE, JSON.stringify(comments, null, 2), 'utf8');
  } catch (err) {
    console.error('Error writing comments.json:', err);
  }
}

// Mime types mapping for static server
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

const server = http.createServer((req, res) => {
  // CORS Headers
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  // Handle OPTIONS preflight request
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const parsedUrl = url.parse(req.url, true);
  const pathname = parsedUrl.pathname;

  // API: Get Timeline Files list
  if (pathname === '/api/files' && req.method === 'GET') {
    const files = scanTimelineFiles();
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(files));
    return;
  }

  // API: Get Comments
  if (pathname === '/api/comments' && req.method === 'GET') {
    const comments = readComments();
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(comments));
    return;
  }

  // API: Add Comment
  if (pathname === '/api/comments' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => {
      body += chunk.toString();
    });
    req.on('end', () => {
      try {
        const { filename, author, content } = JSON.parse(body);
        if (!filename || !author || !content) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: 'Missing required fields' }));
          return;
        }

        const comments = readComments();
        if (!comments[filename]) {
          comments[filename] = [];
        }

        const newComment = {
          id: Date.now().toString(),
          author: author.trim(),
          content: content.trim(),
          timestamp: new Date().toISOString()
        };

        comments[filename].push(newComment);
        writeComments(comments);

        res.writeHead(201, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ success: true, comment: newComment }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Invalid JSON body' }));
      }
    });
    return;
  }

  // API: Upload HTML file
  if (pathname === '/api/upload' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => {
      body += chunk.toString();
    });
    req.on('end', () => {
      try {
        const { filename, content } = JSON.parse(body);
        if (!filename || !content) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: 'Missing required fields' }));
          return;
        }

        // Sanitize filename to prevent directory traversal
        let safeFilename = path.basename(filename);
        if (!safeFilename.endsWith('.html')) {
          safeFilename += '.html';
        }

        const targetPath = path.join(TIMELINE_DIR, safeFilename);
        fs.writeFileSync(targetPath, content, 'utf8');

        // Rescan files and update files.js
        const files = scanTimelineFiles();

        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ success: true, files }));
      } catch (err) {
        console.error('Upload handling error:', err);
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Failed to process file upload' }));
      }
    });
    return;
  }

  // Serve static files
  let safePath = path.normalize(pathname).replace(/^(\.\.[\/\\])+/, '');
  if (safePath === '/' || safePath === '\\') {
    safePath = '/index.html';
  }

  const filePath = path.join(__dirname, safePath);

  // Check if file exists and is not a directory
  fs.stat(filePath, (err, stats) => {
    if (err || !stats.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('404 Not Found');
      return;
    }

    // Determine content type
    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';

    // Stream file contents
    res.writeHead(200, { 'Content-Type': contentType });
    const stream = fs.createReadStream(filePath);
    stream.pipe(res);
  });
});

// Run scan on server start
scanTimelineFiles();

server.listen(PORT, () => {
  console.log(`Server is running at http://localhost:${PORT}`);
});
