import fetch from 'node-fetch';

export class ApiService {
    constructor(config) {
        this.config = config;
        this.baseUrl = config.LEADS_API;
    }

    async fetchLeads(vertical = 'realEstate') {
        try {
            const url = `${this.baseUrl}/${vertical}`;
            console.log(`📡 Fetching leads from: ${url}`);

            const response = await fetch(url, {
                method: 'GET',
                headers: {
                    'Content-Type': 'application/json',
                }
            });

            if (!response.ok) {
                throw new Error(`HTTP error! status: ${response.status}`);
            }

            const data = await response.json();

            // Debug: Log the API response structure
            console.log('🔍 API Response type:', typeof data);
            console.log('🔍 Is array:', Array.isArray(data));
            if (typeof data === 'object' && data !== null) {
                console.log('🔍 Object keys:', Object.keys(data).slice(0, 5));
                if (data.length !== undefined) {
                    console.log('🔍 Data length:', data.length);
                }
            }

            // Handle different response formats
            let leadsArray;
            if (Array.isArray(data)) {
                leadsArray = data;
            } else if (data.data && Array.isArray(data.data)) {
                leadsArray = data.data;
            } else if (data.leads && Array.isArray(data.leads)) {
                leadsArray = data.leads;
            } else if (typeof data === 'object' && data !== null) {
                // Single lead object - convert to array
                leadsArray = [data];
            } else {
                console.error('❌ Unexpected API response:', data);
                throw new Error(`Unexpected API response format: ${typeof data}`);
            }

            console.log(`✅ Successfully fetched ${leadsArray.length} leads`);

            return this.processLeads(leadsArray);
        } catch (error) {
            console.error(`❌ Error fetching leads:`, error);
            throw error;
        }
    }

    processLeads(leads) {
        return leads.map(lead => ({
            type: lead.type,
            avi_level: lead.avi_level,
            avi_reasoning: lead.avi_reasoning,
            leadID: lead.leadID,
            email: lead.email,
            name: lead.name,
            title: lead.title,
            location: lead.location,
            organization_name: lead.organization_name
        }));
    }

    async testConnection(vertical = 'realEstate') {
        try {
            const url = `${this.baseUrl}/${vertical}`;
            const response = await fetch(url, { method: 'HEAD' });
            return response.ok;
        } catch (error) {
            return false;
        }
    }
}