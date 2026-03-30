export class AuthService {
    constructor(browserService) {
        this.browserService = browserService;
        this.isAuthenticated = false;
    }

    async waitForAuthentication() {
        try {
            console.log('🔐 Authentication required - Please sign in to Claude AI');
            console.log('👤 The browser window is open for you to complete sign-in');
            console.log('');
            console.log('📝 After you have successfully logged in to Claude AI:');
            console.log('   1. Complete the login process in the browser');
            console.log('   2. Navigate to your Claude project or wait for it to load');
            console.log('   3. Make sure you can see the chat interface');
            console.log('   4. Press ENTER in this terminal to continue');
            console.log('');

            // Wait for user confirmation
            await this.waitForUserConfirmation();

            // Quick verification that we're authenticated
            const isAuthenticated = await this.verifyAuthentication();

            if (isAuthenticated) {
                this.isAuthenticated = true;
                console.log('✅ Authentication confirmed!');
                return true;
            } else {
                console.log('⚠️  Authentication verification failed. Please try again.');

                // Offer to retry
                console.log('Press ENTER to retry authentication verification, or Ctrl+C to exit');
                await this.waitForUserConfirmation();

                return await this.verifyAuthentication();
            }

        } catch (error) {
            console.error('Authentication failed', error.message);
            throw error;
        }
    }

    async waitForUserConfirmation() {
        return new Promise((resolve) => {
            process.stdin.setRawMode(true);
            process.stdin.resume();
            process.stdin.setEncoding('utf8');

            const onData = (key) => {
                // Check for Enter key (carriage return)
                if (key === '\r' || key === '\n') {
                    process.stdin.setRawMode(false);
                    process.stdin.pause();
                    process.stdin.removeListener('data', onData);
                    console.log('✓ Proceeding with verification...');
                    resolve();
                }
                // Check for Ctrl+C
                else if (key === '\u0003') {
                    process.stdin.setRawMode(false);
                    process.stdin.pause();
                    process.stdin.removeListener('data', onData);
                    console.log('\n❌ Operation cancelled by user');
                    process.exit(0);
                }
            };

            process.stdin.on('data', onData);
        });
    }

    async verifyAuthentication() {
        try {
            console.log('🔍 Verifying authentication status...');

            const authState = await this.browserService.page.evaluate(() => {
                const currentUrl = window.location.href;
                const bodyText = document.body.innerText.toLowerCase();
                const pageTitle = document.title.toLowerCase();

                // Check for sign-in page indicators
                const isOnSignInPage = currentUrl.includes('signin') ||
                                      currentUrl.includes('login') ||
                                      currentUrl.includes('auth') ||
                                      bodyText.includes('continue with google') ||
                                      bodyText.includes('sign in') ||
                                      bodyText.includes('log in') ||
                                      bodyText.includes('create account') ||
                                      pageTitle.includes('sign in') ||
                                      pageTitle.includes('log in');

                // Check for Claude project page indicators
                const isOnClaudeProject = currentUrl.includes('claude.ai/project/') ||
                                         currentUrl.includes('claude.ai/chat');

                // Check for main input area (Claude's chat input) - be more flexible
                const inputSelectors = [
                    'div[contenteditable="true"]',
                    'textarea[placeholder*="Message"]',
                    'textarea[placeholder*="Ask"]',
                    'textarea[placeholder*="message"]',
                    '[data-testid="chat-input"]',
                    '.ProseMirror',
                    'div[role="textbox"]'
                ];

                let hasMainInput = false;
                for (const selector of inputSelectors) {
                    if (document.querySelector(selector)) {
                        hasMainInput = true;
                        break;
                    }
                }

                // Check for user profile or authenticated elements
                const profileSelectors = [
                    '[data-testid="user-menu"]',
                    '[data-testid="user-avatar"]',
                    '.user-avatar',
                    '.profile',
                    'button[aria-label*="profile"]',
                    'button[aria-label*="account"]',
                    'button[aria-label*="user"]'
                ];

                let hasUserProfile = false;
                for (const selector of profileSelectors) {
                    if (document.querySelector(selector)) {
                        hasUserProfile = true;
                        break;
                    }
                }

                // Check for Claude UI elements
                const hasClaudeUI = document.querySelector('.claude-chat, .conversation, .message-list, .chat-container') ||
                                   pageTitle.includes('claude') ||
                                   bodyText.includes('claude');

                // More lenient authentication check
                const isAuthenticated = !isOnSignInPage &&
                                       (isOnClaudeProject || hasClaudeUI) &&
                                       (hasUserProfile || hasMainInput ||
                                        (isOnClaudeProject && !bodyText.includes('sign in') && !bodyText.includes('log in')));

                return {
                    url: currentUrl,
                    isOnSignInPage,
                    isOnClaudeProject,
                    hasUserProfile,
                    hasMainInput,
                    hasClaudeUI,
                    pageTitle: document.title,
                    bodySnippet: bodyText.substring(0, 200),
                    isAuthenticated
                };
            });

            console.log('🔍 Authentication verification:', {
                url: authState.url.substring(0, 80) + '...',
                isAuthenticated: authState.isAuthenticated,
                hasMainInput: authState.hasMainInput,
                isOnClaudeProject: authState.isOnClaudeProject,
                hasUserProfile: authState.hasUserProfile,
                pageTitle: authState.pageTitle
            });

            if (authState.isAuthenticated) {
                console.log('✅ Authentication verified successfully');
                return true;
            } else {
                console.log('⚠️  Authentication not confirmed:');
                console.log('   - Is on sign-in page:', authState.isOnSignInPage);
                console.log('   - Has user profile:', authState.hasUserProfile);
                console.log('   - Has main input:', authState.hasMainInput);
                console.log('   - Is on Claude project:', authState.isOnClaudeProject);
                console.log('   - Has Claude UI:', authState.hasClaudeUI);
                console.log('   - Page title:', authState.pageTitle);
                console.log('   - Body snippet:', authState.bodySnippet.substring(0, 100) + '...');
                return false;
            }

        } catch (error) {
            console.error('Error verifying authentication:', error.message);
            return false;
        }
    }

    async ensureAuthenticated() {
        if (this.isAuthenticated) {
            console.log('Already authenticated');
            return true;
        }

        // First check if already signed in
        try {
            // Use the same verification logic as verifyAuthentication
            const isAlreadyAuthenticated = await this.verifyAuthentication();

            if (isAlreadyAuthenticated) {
                console.log('✅ Already authenticated - skipping auth flow');
                this.isAuthenticated = true;
                return true;
            }

            console.log('🔐 Authentication required - starting auth flow');

        } catch (error) {
            console.log('🔐 Initial auth check failed, proceeding with authentication flow');
        }

        return await this.waitForAuthentication();
    }

    async handleAuthenticationError() {
        console.error('❌ Authentication verification failed');
        console.log('💡 Troubleshooting:');
        console.log('   1. Make sure you are fully logged into Claude AI');
        console.log('   2. Navigate to your Claude project page');
        console.log('   3. Check that the chat interface is visible and ready');
        console.log('   4. Press ENTER to retry verification');

        throw new Error('Authentication required but not verified');
    }
}