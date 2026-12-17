import axios from 'axios';
import { URLSearchParams } from 'url';
import EventEmitter from 'events';
import { EnphaseUrls } from './constants.js';

class EnvoyToken extends EventEmitter {
    constructor(config) {
        super();
        this.user = config.user;
        this.passwd = config.passwd;
        this.serialNumber = config.serialNumber;
        this.logWarn = config.logWarn;
        this.logError = config.logError;

        // Session cookie of the last successful login, the caller keeps it when the token request fails
        this.cookie = null;
    }

    // A session cookie from a previous login is used first, every new login opens one more session
    // and Enlighten refuses logins when an account has too many active sessions
    async refreshToken(sessionCookie = null) {
        try {
            let tokenData = null;

            if (sessionCookie) {
                this.cookie = sessionCookie;
                try {
                    tokenData = await this.getToken(sessionCookie);
                } catch (error) {
                    // Server errors keep the session for the next try, a refused session needs a new login
                    if (error.status !== 401 && error.status !== 403) throw error;
                }

                // An expired session gets no token data (the request is redirected to the login page)
                if (!tokenData) this.cookie = null;
            }

            if (!tokenData) {
                const cookie = await this.loginToEnlighten();
                if (!cookie) return null;
                this.cookie = cookie;

                tokenData = await this.getToken(cookie);
                if (!tokenData) return null;
            }

            // Determine if token is installer or user (12h = 43200 seconds)
            const installerToken = (tokenData.expires_at - tokenData.generation_time) === 43200;
            tokenData.installer = installerToken;

            this.emit('success', `Token ${installerToken ? 'installer' : 'user'}, expires at: ${new Date(tokenData.expires_at * 1000).toLocaleString()}`);

            return tokenData;
        } catch (error) {
            throw new Error(`Refresh token error: ${error}`);
        }
    }

    async loginToEnlighten() {
        try {
            const form = new URLSearchParams();
            form.append('user[email]', this.user);
            form.append('user[password]', this.passwd);

            const response = await axios({
                method: 'POST',
                baseURL: EnphaseUrls.BaseUrl,
                url: EnphaseUrls.Login,
                headers: {
                    'Content-Type': 'application/x-www-form-urlencoded'
                },
                data: form,
                timeout: 10000
            });

            if (response.status !== 200) {
                if (this.logError) this.emit('error', `Login failed with status code: ${response.status}`);
                return null;
            }

            const cookie = response.headers['set-cookie'];
            if (!cookie) {
                if (this.logWarn) this.emit('warn', `No cookie returned from login. Response headers: ${JSON.stringify(response.headers)}`);
                return null;
            }

            return cookie;
        } catch (error) {
            throw new Error(`Login to Enlighten error: ${error}`);
        }
    }

    async getToken(cookie) {
        try {
            const response = await axios({
                method: 'GET',
                baseURL: EnphaseUrls.BaseUrl,
                url: EnphaseUrls.EntrezAuthToken,
                params: {
                    serial_num: this.serialNumber
                },
                headers: {
                    Accept: 'application/json',
                    Cookie: cookie
                },
                timeout: 10000
            });

            const tokenData = response.data;

            if (!tokenData?.token || !tokenData.expires_at || !tokenData.generation_time) {
                if (this.logWarn) this.emit('warn', `Incomplete token data: ${typeof tokenData === 'string' ? `${tokenData.slice(0, 100)}...` : JSON.stringify(tokenData)}`);
                return null;
            }

            return tokenData;
        } catch (error) {
            const getTokenError = new Error(`Get token error: ${error}`);
            getTokenError.status = error.response?.status;
            throw getTokenError;
        }
    }
}

export default EnvoyToken;