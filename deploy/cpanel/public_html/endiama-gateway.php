<?php
/**
 * ENDIAMA Sala de Imprensa — gateway HTTP para o Apache do cPanel.
 *
 * PORQUÊ: o Apache desta conta recusa RewriteRule com a flag [P] em .htaccess
 * (erro EA4-418, "proxy [P] flag is not permitted in per-directory context"),
 * e activar RewriteOptions AllowPerDirProxy exige acesso administrativo. Este
 * ficheiro substitui essas regras: o .htaccess reescreve (sem [P]) os pedidos
 * que não correspondem a um ficheiro real para este script, que os
 * reencaminha para os dois serviços Node.js desta aplicação, na própria
 * máquina.
 *
 * SEGURANÇA — isto NÃO é um proxy aberto:
 *  - os destinos são fixos (127.0.0.1, duas portas definidas abaixo); nenhum
 *    valor do pedido escolhe o host, a porta ou o esquema;
 *  - só é aceite um caminho de origem ("/..."), nunca um URL absoluto;
 *  - métodos HTTP limitados à lista abaixo;
 *  - X-Forwarded-For é SEMPRE substituído pelo IP real visto pelo Apache
 *    (REMOTE_ADDR); o valor enviado pelo cliente é descartado, para que não
 *    seja possível forjar o IP (limite de pedidos, auditoria, comentários).
 *
 * Gerado/instalado por scripts/deploy-cpanel.sh — não editar no servidor: as
 * alterações seriam substituídas no próximo deploy. Compatível com PHP >= 7.4
 * e requer a extensão curl.
 */

declare(strict_types=1);

// Substituídos pelo deploy a partir de deploy.env (FRONTEND_PORT/BACKEND_PORT).
const ENDIAMA_FRONTEND_PORT = 5180;
const ENDIAMA_BACKEND_PORT = 4000;

const ENDIAMA_CONNECT_TIMEOUT = 5;      // segundos para estabelecer ligação
const ENDIAMA_TOTAL_TIMEOUT = 600;      // segundos (uploads de vídeo grandes)
const ENDIAMA_MAX_URI_LENGTH = 8192;
const ENDIAMA_ALLOWED_METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'];

// Cabeçalhos "hop-by-hop" (RFC 9110 §7.6.1) e os que o gateway define por si.
const ENDIAMA_SKIP_REQUEST_HEADERS = [
    'host', 'connection', 'keep-alive', 'proxy-connection', 'proxy-authorization',
    'te', 'trailer', 'transfer-encoding', 'upgrade', 'content-length', 'expect',
    'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'x-forwarded-port', 'x-real-ip', 'forwarded',
];
const ENDIAMA_SKIP_RESPONSE_HEADERS = [
    'connection', 'keep-alive', 'proxy-connection', 'te', 'trailer', 'transfer-encoding', 'upgrade',
];

/**
 * Qual serviço trata cada caminho. Tudo o que não for da API/ficheiros
 * carregados vai para o Next.js. /api/revalidate é uma rota do próprio Next.js
 * (invalidação de cache chamada pelo painel admin), não do backend.
 */
function endiama_upstream_port(string $path): int
{
    if ($path === '/api/revalidate' || strpos($path, '/api/revalidate/') === 0) {
        return ENDIAMA_FRONTEND_PORT;
    }
    if ($path === '/api' || strpos($path, '/api/') === 0
        || strpos($path, '/uploads/') === 0
        || $path === '/rss.xml') {
        return ENDIAMA_BACKEND_PORT;
    }
    return ENDIAMA_FRONTEND_PORT;
}

function endiama_fail(int $status, string $title, string $detail, ?int $retryAfter = null): void
{
    if (!headers_sent()) {
        http_response_code($status);
        header('Content-Type: text/html; charset=utf-8');
        header('Cache-Control: no-store');
        header('X-Endiama-Gateway: error');
        if ($retryAfter !== null) {
            header('Retry-After: ' . $retryAfter);
        }
    }
    $t = htmlspecialchars($title, ENT_QUOTES, 'UTF-8');
    $d = htmlspecialchars($detail, ENT_QUOTES, 'UTF-8');
    echo "<!doctype html><html lang=\"pt\"><head><meta charset=\"utf-8\"><meta name=\"robots\" content=\"noindex\">"
        . "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>{$t}</title></head>"
        . "<body style=\"font-family:system-ui,sans-serif;max-width:40rem;margin:4rem auto;padding:0 1rem;color:#1a1a1a\">"
        . "<h1 style=\"color:#0b7a3e\">ENDIAMA Notícias</h1><p><strong>{$t}</strong></p><p>{$d}</p></body></html>";
}

/** Cabeçalhos do pedido, incluindo Authorization (que o PHP-FPM costuma esconder). */
function endiama_request_headers(): array
{
    $headers = [];
    if (function_exists('getallheaders')) {
        foreach (getallheaders() as $name => $value) {
            $headers[strtolower((string) $name)] = [(string) $name, (string) $value];
        }
    } else {
        foreach ($_SERVER as $key => $value) {
            if (strpos($key, 'HTTP_') === 0) {
                $name = str_replace(' ', '-', ucwords(strtolower(str_replace('_', ' ', substr($key, 5)))));
                $headers[strtolower($name)] = [$name, (string) $value];
            }
        }
        foreach (['CONTENT_TYPE' => 'Content-Type', 'CONTENT_LENGTH' => 'Content-Length'] as $key => $name) {
            if (isset($_SERVER[$key]) && $_SERVER[$key] !== '') {
                $headers[strtolower($name)] = [$name, (string) $_SERVER[$key]];
            }
        }
    }
    if (!isset($headers['authorization'])) {
        // Passado pelo .htaccess com [E=HTTP_AUTHORIZATION:...]
        foreach (['HTTP_AUTHORIZATION', 'REDIRECT_HTTP_AUTHORIZATION'] as $key) {
            if (!empty($_SERVER[$key])) {
                $headers['authorization'] = ['Authorization', (string) $_SERVER[$key]];
                break;
            }
        }
    }
    return $headers;
}

/**
 * Se o PHP já tiver consumido um corpo multipart (enable_post_data_reading
 * activo, por exemplo se o .user.ini não foi aplicado), php://input fica vazio.
 * Nesse caso o formulário é reconstruído a partir de $_POST/$_FILES para que os
 * uploads do painel admin continuem a funcionar. Devolve null se não for preciso.
 */
function endiama_rebuild_multipart(): ?array
{
    if (empty($_FILES) && empty($_POST)) {
        return null;
    }
    $fields = [];
    $flatten = function (string $prefix, $value) use (&$fields, &$flatten): void {
        if (is_array($value)) {
            foreach ($value as $k => $v) {
                $flatten($prefix . '[' . $k . ']', $v);
            }
        } else {
            $fields[$prefix] = (string) $value;
        }
    };
    foreach ($_POST as $key => $value) {
        $flatten((string) $key, $value);
    }
    foreach ($_FILES as $key => $file) {
        if (is_array($file['tmp_name'])) {
            // Vários ficheiros no mesmo campo (name="campo[]").
            foreach ($file['tmp_name'] as $i => $tmp) {
                if ((int) $file['error'][$i] !== UPLOAD_ERR_OK) {
                    return ['error' => (int) $file['error'][$i]];
                }
                $fields[$key . '[' . $i . ']'] = new CURLFile($tmp, (string) $file['type'][$i], (string) $file['name'][$i]);
            }
        } else {
            if ((int) $file['error'] !== UPLOAD_ERR_OK) {
                return ['error' => (int) $file['error']];
            }
            $fields[(string) $key] = new CURLFile($file['tmp_name'], (string) $file['type'], (string) $file['name']);
        }
    }
    return ['fields' => $fields];
}

function endiama_run(): void
{
    if (!function_exists('curl_init')) {
        endiama_fail(500, 'Configuração do servidor incompleta', 'A extensão PHP curl não está activa para este domínio (MultiPHP INI Editor / Select PHP Version).');
        return;
    }

    $method = strtoupper((string) ($_SERVER['REQUEST_METHOD'] ?? 'GET'));
    if (!in_array($method, ENDIAMA_ALLOWED_METHODS, true)) {
        header('Allow: ' . implode(', ', ENDIAMA_ALLOWED_METHODS));
        endiama_fail(405, 'Método não permitido', 'Este método HTTP não é suportado.');
        return;
    }

    // Caminho original pedido pelo visitante (o .htaccess reescreve
    // internamente, por isso REQUEST_URI mantém o URL original).
    $uri = (string) ($_SERVER['REQUEST_URI'] ?? '/');
    if ($uri === '' || $uri[0] !== '/' || strlen($uri) > ENDIAMA_MAX_URI_LENGTH || preg_match('/[\x00-\x20\x7f]/', $uri)) {
        endiama_fail(400, 'Pedido inválido', 'O endereço pedido não é válido.');
        return;
    }
    $path = (string) parse_url('http://localhost' . $uri, PHP_URL_PATH);
    $port = endiama_upstream_port($path);
    $target = 'http://127.0.0.1:' . $port . $uri;

    $incoming = endiama_request_headers();
    $outgoing = [];
    foreach ($incoming as $lower => $pair) {
        if (in_array($lower, ENDIAMA_SKIP_REQUEST_HEADERS, true)) {
            continue;
        }
        $outgoing[$lower] = $pair[0] . ': ' . $pair[1];
    }

    $clientIp = (string) ($_SERVER['REMOTE_ADDR'] ?? '');
    $https = (!empty($_SERVER['HTTPS']) && strtolower((string) $_SERVER['HTTPS']) !== 'off')
        || (string) ($_SERVER['SERVER_PORT'] ?? '') === '443';
    $host = (string) ($_SERVER['HTTP_HOST'] ?? 'localhost');

    $outgoing['host'] = 'Host: ' . $host;
    // Nunca reencaminhar o X-Forwarded-For do cliente (já excluído acima):
    // o único valor de confiança é o endereço da ligação ao Apache.
    $outgoing['x-forwarded-for'] = 'X-Forwarded-For: ' . $clientIp;
    $outgoing['x-forwarded-host'] = 'X-Forwarded-Host: ' . $host;
    $outgoing['x-forwarded-proto'] = 'X-Forwarded-Proto: ' . ($https ? 'https' : 'http');
    $outgoing['x-forwarded-port'] = 'X-Forwarded-Port: ' . ($https ? '443' : '80');
    $outgoing['expect'] = 'Expect:'; // sem "100-continue"

    $ch = curl_init($target);
    $options = [
        CURLOPT_CUSTOMREQUEST => $method,
        CURLOPT_FOLLOWLOCATION => false,
        CURLOPT_RETURNTRANSFER => false,
        CURLOPT_CONNECTTIMEOUT => ENDIAMA_CONNECT_TIMEOUT,
        CURLOPT_TIMEOUT => ENDIAMA_TOTAL_TIMEOUT,
        CURLOPT_HTTP_VERSION => CURL_HTTP_VERSION_1_1,
        CURLOPT_PROTOCOLS => CURLPROTO_HTTP,
        CURLOPT_NOBODY => $method === 'HEAD',
    ];

    // Corpo do pedido.
    $contentLength = isset($_SERVER['CONTENT_LENGTH']) && $_SERVER['CONTENT_LENGTH'] !== '' ? (int) $_SERVER['CONTENT_LENGTH'] : null;
    $chunked = isset($incoming['transfer-encoding']) && stripos($incoming['transfer-encoding'][1], 'chunked') !== false;
    $hasBody = !in_array($method, ['GET', 'HEAD'], true) && (($contentLength !== null && $contentLength > 0) || $chunked);
    $input = null;
    if ($hasBody) {
        $isMultipart = isset($incoming['content-type']) && stripos($incoming['content-type'][1], 'multipart/form-data') === 0;
        // Em PHP-FPM o .user.ini é aplicado depois de o PHP decidir se analisa o
        // multipart; ini_get() não é fiável aqui. Se o PHP já consumiu o corpo
        // (há $_FILES/$_POST), php://input está vazio e o pedido é reconstruído.
        $rebuilt = $isMultipart && (!empty($_FILES) || !empty($_POST)) ? endiama_rebuild_multipart() : null;
        if ($rebuilt !== null && isset($rebuilt['error'])) {
            $status = in_array($rebuilt['error'], [UPLOAD_ERR_INI_SIZE, UPLOAD_ERR_FORM_SIZE], true) ? 413 : 400;
            endiama_fail($status, 'Upload recusado pelo PHP', 'Código de erro de upload do PHP: ' . $rebuilt['error'] . '. Aumente upload_max_filesize/post_max_size ou aplique o .user.ini do gateway.');
            return;
        }
        if ($rebuilt !== null) {
            // O curl gera um novo multipart com o seu próprio boundary.
            unset($outgoing['content-type']);
            $options[CURLOPT_POSTFIELDS] = $rebuilt['fields'];
        } else {
            // Caminho normal: corpo original transmitido em fluxo, sem o
            // carregar inteiro para memória (uploads de vídeo).
            $input = fopen('php://input', 'rb');
            $pending = (string) fread($input, 65536);
            if ($pending === '' && $contentLength !== null && $contentLength > 0) {
                // O PHP descartou o corpo (p. ex. acima de post_max_size).
                endiama_fail(413, 'Pedido demasiado grande', 'O PHP descartou o corpo do pedido (' . $contentLength . ' bytes). Verifique post_max_size/upload_max_filesize (MultiPHP INI Editor do cPanel).');
                return;
            }
            $options[CURLOPT_UPLOAD] = true;
            $options[CURLOPT_READFUNCTION] = static function ($ch, $fd, int $length) use ($input, &$pending): string {
                if ($pending !== '') {
                    $chunk = substr($pending, 0, $length);
                    $pending = (string) substr($pending, strlen($chunk));
                    return $chunk;
                }
                $chunk = fread($input, $length);
                return $chunk === false ? '' : $chunk;
            };
            $options[CURLOPT_INFILESIZE] = $contentLength !== null ? $contentLength : -1;
        }
    }

    $options[CURLOPT_HTTPHEADER] = array_values($outgoing);

    // Resposta: cabeçalhos e corpo reenviados à medida que chegam.
    $state = ['status' => 0, 'headers' => [], 'sent' => false];
    $emitHeaders = static function () use (&$state): void {
        if ($state['sent'] || headers_sent()) {
            $state['sent'] = true;
            return;
        }
        header_remove('X-Powered-By');
        http_response_code($state['status'] > 0 ? $state['status'] : 502);
        $hasContentType = false;
        foreach ($state['headers'] as $line) {
            if (stripos($line, 'content-type:') === 0) {
                $hasContentType = true;
            }
            header($line, false);
        }
        if (!$hasContentType) {
            // Evita que o PHP acrescente "text/html" a respostas sem corpo (204/304).
            header('Content-Type:');
        }
        $state['sent'] = true;
    };
    $options[CURLOPT_HEADERFUNCTION] = static function ($ch, string $line) use (&$state, $emitHeaders): int {
        $length = strlen($line);
        $trimmed = rtrim($line, "\r\n");
        if (preg_match('#^HTTP/\d(?:\.\d)?\s+(\d{3})#', $trimmed, $m)) {
            $status = (int) $m[1];
            if ($status >= 100 && $status < 200) {
                return $length; // respostas intermédias (1xx) não são reenviadas
            }
            $state['status'] = $status;
            $state['headers'] = [];
            return $length;
        }
        if ($trimmed === '') {
            if ($state['status'] >= 200) {
                $emitHeaders();
            }
            return $length;
        }
        $colon = strpos($trimmed, ':');
        if ($colon !== false) {
            $name = strtolower(trim(substr($trimmed, 0, $colon)));
            if (!in_array($name, ENDIAMA_SKIP_RESPONSE_HEADERS, true)) {
                $state['headers'][] = $trimmed;
            }
        }
        return $length;
    };
    $options[CURLOPT_WRITEFUNCTION] = static function ($ch, string $data) use ($emitHeaders): int {
        $emitHeaders();
        echo $data;
        flush();
        return strlen($data);
    };

    curl_setopt_array($ch, $options);
    $ok = curl_exec($ch);
    $errno = curl_errno($ch);
    $error = curl_error($ch);
    curl_close($ch);
    if ($input !== null) {
        fclose($input);
    }

    if ($ok === false || $errno !== 0) {
        error_log(sprintf('[endiama-gateway] %s %s -> 127.0.0.1:%d falhou (curl %d: %s)', $method, $path, $port, $errno, $error));
        if (!$state['sent']) {
            $timeout = $errno === CURLE_OPERATION_TIMEDOUT;
            endiama_fail(
                $timeout ? 504 : 502,
                $timeout ? 'O serviço demorou demasiado a responder' : 'Serviço temporariamente indisponível',
                'O portal está a ser actualizado ou reiniciado. Tente novamente dentro de instantes.',
                30
            );
        }
        return;
    }
    $emitHeaders();
}

// Sem buffers do PHP: o conteúdo segue para o visitante à medida que chega.
@ini_set('zlib.output_compression', '0');
@ini_set('output_buffering', '0');
@ini_set('implicit_flush', '1');
while (ob_get_level() > 0) {
    ob_end_clean();
}
@set_time_limit(ENDIAMA_TOTAL_TIMEOUT + 30);
endiama_run();
