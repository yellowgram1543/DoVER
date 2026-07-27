const { GoogleGenerativeAI } = require('@google/generative-ai');
const fs = require('fs');
const mime = require('mime-types');
const dotenv = require('dotenv');

dotenv.config();

/**
 * Gemini Summary Service (SDK Version)
 * Simplified for maximum reliability with API Key.
 */

const API_KEY = process.env.GEMINI_API_KEY;

if (!API_KEY) {
    console.error('[GEMINI] CRITICAL ERROR: GEMINI_API_KEY environment variable is missing.');
    console.error('Please set it in your .env file to enable AI summarization features.');
}

const genAI = API_KEY ? new GoogleGenerativeAI(API_KEY) : null;

async function generateDocumentSummary(ocrText, forensicReport) {
    if (!ocrText || ocrText.trim().length === 0) return { status: "skipped", reason: "No OCR text" };

    try {
        if (!genAI) {
            throw new Error('GEMINI_API_KEY is missing. AI features are disabled.');
        }

        // Use gemini-2.0-flash (current stable free-tier model)
        const model = genAI.getGenerativeModel({ model: "gemini-flash-latest" });

        const prompt = `
            You are a forensic document analyst. Analyze this document.
            OCR TEXT: ${ocrText}
            FORENSIC DATA: ${JSON.stringify(forensicReport)}

            Return a raw JSON object with this exact schema:
            {
              "classification": "string",
              "summary": "string",
              "confidence_score": 0.95,
              "entities": { "parties": [], "dates": [], "amounts": [] },
              "risk_assessment": { "rating": "LOW|MEDIUM|HIGH", "reasoning": "string", "flags": [] }
            }
            Note: confidence_score must be a float between 0.0 and 1.0 based on data quality and forensic health.
        `;

        const result = await model.generateContent(prompt);
        const response = await result.response;
        let text = response.text();
        
        // Remove markdown fences if present
        text = text.replace(/```json/g, '').replace(/```/g, '').trim();
        
        console.log('[GEMINI] ✓ Success');
        return JSON.parse(text);

    } catch (error) {
        console.error('[GEMINI] ✗ Failed:', error.message);
        return { status: "error", reason: error.message };
    }
}

async function extractTextFromImage(filePath) {
    try {
        if (!fs.existsSync(filePath)) throw new Error("File not found");
        if (!genAI) throw new Error("GEMINI_API_KEY is missing. OCR features are disabled.");
        
        const mimeType = mime.lookup(filePath) || 'image/jpeg';
        const imageBase64 = fs.readFileSync(filePath).toString('base64');
        
        const model = genAI.getGenerativeModel({ model: "gemini-flash-latest" });
        const prompt = "Extract all text from this image exactly as written. Do not add any extra commentary.";
        
        const imagePart = {
            inlineData: {
                data: imageBase64,
                mimeType
            }
        };

        const result = await model.generateContent([prompt, imagePart]);
        const response = await result.response;
        return response.text().trim();
    } catch (error) {
        console.error('[GEMINI_VISION] ✗ OCR Failed:', error.message);
        throw error;
    }
}

/**
 * Gemini Document Auditing and Semantic Anomaly Detection Engine
 */
async function auditDocumentContent(ocrText, forensicReport) {
    if (!ocrText || ocrText.trim().length === 0) {
        return { status: "SKIPPED", reason: "No OCR text to audit" };
    }

    try {
        if (!genAI) {
            throw new Error('GEMINI_API_KEY is missing. AI auditing is disabled.');
        }

        const model = genAI.getGenerativeModel({ model: "gemini-flash-latest" });

        const prompt = `
            You are an advanced AI document auditor and semantic anomaly detector. Your job is to audit this document for semantic discrepancies, logical inconsistencies, and potential formatting anomalies.

            OCR TEXT FROM DOCUMENT:
            """
            ${ocrText}
            """

            PIXEL-LEVEL FORENSIC CHECK DATA:
            ${JSON.stringify(forensicReport)}

            Analyze the document text and forensic check data for the following:
            1. **Semantic Discrepancies**: Conflicting dates, mismatched names, mathematical errors (e.g. line items not summing to the total), or logical conflicts.
            2. **Formatting/Structural Anomalies**: Unexpected line spacing variations, font change points, suspicious whitespace blocks, or metadata discrepancies.
            3. **Tamper Indicators**: Text patterns indicative of modification or forgery.

            Return a raw JSON object with this exact schema:
            {
              "status": "CLEAN" | "SUSPICIOUS" | "TAMPERED",
              "confidence_score": 0.95,
              "discrepancies": [
                {
                  "type": "string (e.g., DATE_CONFLICT, MATH_ERROR, IDENTITY_MISMATCH)",
                  "description": "string describing the mismatch/error",
                  "severity": "LOW" | "MEDIUM" | "HIGH"
                }
              ],
              "anomalies": [
                "string describing structural or formatting anomaly"
              ],
              "audit_summary": "string summarizing the overall integrity of the document text"
            }
            Ensure the response is valid JSON and nothing else.
        `;

        const result = await model.generateContent(prompt);
        const response = await result.response;
        let text = response.text();
        
        // Remove markdown fences
        text = text.replace(/```json/g, '').replace(/```/g, '').trim();
        
        console.log('[GEMINI_AUDITOR] ✓ Document audited successfully');
        return JSON.parse(text);

    } catch (error) {
        console.error('[GEMINI_AUDITOR] ✗ Auditing failed:', error.message);
        return { 
            status: "ERROR", 
            confidence_score: 0.0,
            discrepancies: [{ type: "AUDIT_EXCEPTION", description: error.message, severity: "HIGH" }],
            anomalies: ["Failed to run AI semantic check due to system error"],
            audit_summary: "Failed to audit document text due to API or parsing exceptions."
        };
    }
}

module.exports = { generateDocumentSummary, extractTextFromImage, auditDocumentContent };
