// Mock JWT Authentication Manager

// Helper to base64 encode/decode JSON objects to look like real JWT tokens
const base64UrlEncode = (obj) => {
  const str = JSON.stringify(obj);
  return btoa(unescape(encodeURIComponent(str)))
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
};

const base64UrlDecode = (str) => {
  let base64 = str.replace(/-/g, '+').replace(/_/g, '/');
  while (base64.length % 4) {
    base64 += '=';
  }
  return JSON.parse(decodeURIComponent(escape(atob(base64))));
};

/**
 * Generate a simulated JWT token signed on the client side
 */
export function generateMockJWT(username) {
  const header = { alg: "HS256", typ: "JWT" };
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    sub: username,
    name: username === 'admin' ? 'Ops Lead' : 'ReadOnly User',
    role: username === 'admin' ? 'admin' : 'viewer',
    iat: now,
    exp: now + 3600 * 2 // 2 hours expiration
  };
  
  const token = `${base64UrlEncode(header)}.${base64UrlEncode(payload)}.simulated_signature_hash`;
  return token;
}

/**
 * Validates and decodes the mock JWT token
 */
export function verifyAndDecodeToken(token) {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  
  try {
    const payload = base64UrlDecode(parts[1]);
    const now = Math.floor(Date.now() / 1000);
    
    // Check expiration
    if (payload.exp && now > payload.exp) {
      console.warn("Token expired");
      return null;
    }
    
    return payload;
  } catch (e) {
    console.error("Failed to decode token", e);
    return null;
  }
}

/**
 * Check if the user is authenticated, redirecting to login.html if not.
 */
export function checkAuthGuard() {
  const currentPath = window.location.pathname;
  const isLoginPage = currentPath.endsWith('login.html') || currentPath === '/login';
  
  const token = localStorage.getItem('jwt_token');
  const payload = verifyAndDecodeToken(token);
  
  if (payload) {
    // If logged in and trying to access login page, redirect to index
    if (isLoginPage) {
      window.location.href = './index.html';
    }
    return payload;
  } else {
    // If not logged in and not on login page, redirect to login
    if (!isLoginPage) {
      // Clean up token just in case it was invalid/expired
      localStorage.removeItem('jwt_token');
      window.location.href = './login.html';
    }
    return null;
  }
}

/**
 * Authenticates user credentials and sets token
 */
export function loginUser(username, password) {
  // Simple credential validation (simulate database lookup)
  if (username === 'admin' && password === 'admin') {
    const token = generateMockJWT(username);
    localStorage.setItem('jwt_token', token);
    return { success: true, token };
  }
  return { success: false, error: "Invalid username or password (hint: use admin / admin)" };
}

/**
 * Clears JWT session and redirects to login screen
 */
export function logoutUser() {
  localStorage.removeItem('jwt_token');
  window.location.href = './login.html';
}

// Run guard check immediately upon file load
checkAuthGuard();
