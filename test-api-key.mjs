// Test script to verify Gemini API key
import { GoogleGenAI } from '@google/genai';

// Manually read the API key from .env.local
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

let apiKey = null;

try {
    const envContent = readFileSync(join(__dirname, '.env.local'), 'utf-8');
    const match = envContent.match(/VITE_GEMINI_API_KEY\s*=\s*(.+)/);
    if (match) {
        apiKey = match[1].trim();
    }
} catch (error) {
    console.error('❌ Could not read .env.local file');
    process.exit(1);
}

console.log('='.repeat(60));
console.log('🔍 Gemini API Key Test');
console.log('='.repeat(60));
console.log(`API Key found: ${apiKey ? 'YES' : 'NO'}`);
console.log(`API Key length: ${apiKey ? apiKey.length : 0} characters`);
console.log(`API Key preview: ${apiKey ? apiKey.substring(0, 20) + '...' : 'N/A'}`);
console.log('='.repeat(60));

if (!apiKey) {
    console.error('❌ ERROR: No API key found in .env.local');
    console.log('\nMake sure your .env.local file contains:');
    console.log('VITE_GEMINI_API_KEY=your_actual_api_key_here');
    process.exit(1);
}

console.log('\n🧪 Testing API key with Gemini API...\n');

try {
    const ai = new GoogleGenAI({ apiKey });

    const response = await ai.models.generateContent({
        model: 'gemini-2.5-flash',
        contents: [{ role: 'user', parts: [{ text: 'Say "Hello! API key is working."' }] }],
    });

    console.log('✅ SUCCESS! API key is valid and working!');
    console.log('\nResponse from Gemini:');
    console.log(response.text);
    console.log('\n' + '='.repeat(60));
    console.log('✅ Your API key is configured correctly!');
    console.log('Now restart your dev server: Ctrl+C then npm run dev');
    console.log('='.repeat(60));

} catch (error) {
    console.error('❌ ERROR: API key test failed!');
    console.error('\nError details:');
    console.error(`Status: ${error.status || 'Unknown'}`);
    console.error(`Message: ${error.message || 'Unknown error'}`);

    console.log('\n' + '='.repeat(60));
    console.log('🔧 Troubleshooting steps:');
    console.log('='.repeat(60));

    if (error.status === 401 || error.status === 403) {
        console.log('1. Your API key is INVALID or EXPIRED');
        console.log('2. Get a new API key from: https://aistudio.google.com/apikey');
        console.log('3. Make sure you copied the ENTIRE key (no spaces)');
        console.log('4. Update .env.local with the new key');
    } else if (error.status === 429) {
        console.log('1. You have exceeded the API rate limit');
        console.log('2. Wait a few minutes and try again');
        console.log('3. Or get a new API key');
    } else {
        console.log('1. Check your internet connection');
        console.log('2. Verify the API key is correct');
        console.log('3. Try generating a new API key');
    }

    console.log('='.repeat(60));
    process.exit(1);
}
