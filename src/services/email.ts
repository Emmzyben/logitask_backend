import https from 'https';
import { URL } from 'url';

const PHP_EMAIL_ENDPOINT = 'https://connecta.uk/send_email2.php';

// HTTPS agent that ignores SSL certificate errors (matches user-provided endpoint config)
const httpsAgent = new https.Agent({
  rejectUnauthorized: false,
});

function generateHtmlEmail(messageText: string): string {
  const formattedMessage = messageText.replace(/\n/g, '<br>');
  const year = new Date().getFullYear();

  return `
    <!DOCTYPE html>
    <html>
    <head>
        <meta charset="UTF-8">
        <style>
            body {
                font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
                background-color: #f9f9f9;
                margin: 0;
                padding: 0;
                color: #333333;
            }
            .container {
                max-width: 600px;
                margin: 40px auto;
                background-color: #ffffff;
                border: 1px solid #dddddd;
            }
            .header {
                background-color: #222222;
                padding: 24px;
                text-align: center;
                border-bottom: 4px solid #EEC41E;
            }
            .header h1 {
                color: #ffffff;
                margin: 0;
                font-size: 24px;
                font-weight: 700;
                letter-spacing: 0.5px;
            }
            .header h1 span {
                color: #EEC41E;
            }
            .content {
                padding: 32px;
                font-size: 16px;
                line-height: 1.6;
                color: #444444;
            }
            .footer {
                background-color: #f1f1f1;
                padding: 20px;
                text-align: center;
                font-size: 13px;
                color: #777777;
                border-top: 1px solid #eeeeee;
            }
        </style>
    </head>
    <body>
        <div class="container">
            <div class="header">
                <h1>Logi<span>Task</span></h1>
            </div>
            <div class="content">
                ${formattedMessage}
            </div>
            <div class="footer">
                &copy; ${year} LogiTask. All rights reserved.
            </div>
        </div>
    </body>
    </html>
  `.trim();
}

export interface EmailResult {
  success: boolean;
  messageId?: string;
  message: string;
  error?: string;
}

export async function sendEmail(to: string, subject: string, message: string): Promise<EmailResult> {
  const htmlMessage = generateHtmlEmail(message);
  const payload = JSON.stringify({
    email: to,
    subject,
    message: htmlMessage,
  });

  const target = new URL(PHP_EMAIL_ENDPOINT);

  return new Promise((resolve) => {
    const req = https.request(
      {
        hostname: target.hostname,
        path: target.pathname + target.search,
        method: 'POST',
        agent: httpsAgent,
        timeout: 30000,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
        },
      },
      (res) => {
        let body = '';
        res.on('data', (chunk) => {
          body += chunk;
        });
        res.on('end', () => {
          try {
            const data = JSON.parse(body);
            if (data && data.status === 'success') {
              resolve({
                success: true,
                messageId: `php-${Date.now()}`,
                message: 'Email sent successfully',
              });
              return;
            }
            console.error('PHP email endpoint returned error:', data);
            resolve({
              success: false,
              error: data?.message || 'Unknown error from email server',
              message: 'Failed to send email',
            });
          } catch (err: any) {
            console.error('Failed to parse email endpoint response:', body);
            resolve({
              success: false,
              error: err?.message || 'Invalid JSON response from email server',
              message: 'Failed to send email',
            });
          }
        });
      }
    );

    req.on('timeout', () => {
      req.destroy();
      resolve({
        success: false,
        error: 'Timeout',
        message: 'Email server timeout. Please try again.',
      });
    });

    req.on('error', (err) => {
      console.error('Error sending email via PHP endpoint:', err.message);
      resolve({
        success: false,
        error: err.message,
        message: 'Failed to send email. Please try again later.',
      });
    });

    req.write(payload);
    req.end();
  });
}
