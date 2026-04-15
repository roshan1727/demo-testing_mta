import json
import os
from langchain.memory import ConversationBufferMemory
from flask import Flask, request, jsonify
from langchain_community.agent_toolkits.sql.base import create_sql_agent
from langchain_community.agent_toolkits.sql.toolkit import SQLDatabaseToolkit
from langchain.agents import AgentExecutor
from langchain_community.utilities import SQLDatabase
from gen_ai_hub.proxy.langchain.openai import ChatOpenAI
from langsmith import traceable
from langchain_core.prompts import PromptTemplate
from langchain.prompts.chat import (
    ChatPromptTemplate,SystemMessagePromptTemplate,
    HumanMessagePromptTemplate
)
from sqlalchemy import create_engine
from urllib.parse import quote
import uuid
import ast
from flask_cors import CORS
import markdown
from langchain.schema import HumanMessage, AIMessage


app = Flask(__name__)
CORS(app)
 
port = int(os.environ.get('PORT', 8080))
 
session_db = None
session_data={}
session_memory = {}
session_summaries = {}

if not os.environ.get("LANGCHAIN_TRACING_V2"):
    os.environ["LANGCHAIN_TRACING_V2"] = "true" 
if not os.environ.get("LANGCHAIN_API_KEY"):
    os.environ["LANGCHAIN_API_KEY"] = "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"
if not os.environ.get("AICORE_CLIENT_ID"):
    os.environ['AICORE_CLIENT_ID'] = "sb-42a29a03-b2f4-47de-9a41-e0936be9aaf5!b256749|aicore!b164"
if not os.environ.get("AICORE_AUTH_URL"):
    os.environ['AICORE_AUTH_URL'] = "https://gen-ai.authentication.us10.hana.ondemand.com"
if not os.environ.get("AICORE_CLIENT_SECRET"):
    os.environ['AICORE_CLIENT_SECRET'] = "b5e6caee-15aa-493a-a6ac-1fef0ab6e9fe$Satg7UGYPLsz5YYeXefHpbwTfEqqCkQEbasMDPGHAgU="
if not os.environ.get("AICORE_RESOURCE_GROUP"):
    os.environ['AICORE_RESOURCE_GROUP'] = "default"
if not os.environ.get("AICORE_BASE_URL"):
    os.environ['AICORE_BASE_URL'] = "https://api.ai.prod.us-east-1.aws.ml.hana.ondemand.com/v2"


# GPT4.o
LLM_DEPLOYMENT_ID = "d7fb5b47867280a6"
 
llm = ChatOpenAI(deployment_id= LLM_DEPLOYMENT_ID)

MAX_AI_MESSAGE_CHARS = 2000


import markdown
from bs4 import BeautifulSoup

def convert_markdown_to_inline_html(markdown_text: str) -> str:
    """Convert markdown to HTML with inline CSS styles"""
    html = markdown.markdown(
        markdown_text,
        extensions=[
            'markdown.extensions.codehilite',
            'markdown.extensions.fenced_code',
            'markdown.extensions.tables',
            'markdown.extensions.toc',
            'markdown.extensions.nl2br'
        ],
        extension_configs={
            'markdown.extensions.codehilite': {
                'css_class': 'highlight',
                'use_pygments': False 
            }
        }
    )

    # Step 2: Define tag-to-style mapping
    style_map = {
        'h1': "color:#2c3e50;border-bottom:2px solid #eee;padding-bottom:8px;margin-top:24px;margin-bottom:16px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;",
        'h2': "color:#2c3e50;border-bottom:2px solid #eee;padding-bottom:8px;margin-top:24px;margin-bottom:16px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;",
        'h3': "color:#34495e;margin-top:20px;margin-bottom:10px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;",
        'p': "margin:12px 0;text-align:justify;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;",
        'ul': "padding-left:24px;margin:12px 0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;",
        'ol': "padding-left:24px;margin:12px 0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;",
        'li': "margin:6px 0;",
        'blockquote': "border-left:4px solid #3498db;padding:12px 16px;margin:16px 0;background:#f8f9fa;font-style:italic;border-radius:4px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;",
        'code': "background:#f1f2f6;padding:2px 6px;border-radius:4px;font-family:'SF Mono',Monaco,monospace;color:#e74c3c;font-size:0.9em;",
        'pre': "background:#2c3e50;color:#ecf0f1;padding:16px;border-radius:8px;overflow-x:auto;margin:16px 0;font-family:'SF Mono',Monaco,monospace;",
        'table': "width:100%;border-collapse:collapse;margin:16px 0;border-radius:8px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,0.1);",
        'th': "border:1px solid #ddd;padding:12px;text-align:left;background:#f8f9fa;font-weight:600;",
        'td': "border:1px solid #ddd;padding:12px;text-align:left;",
        'strong': "color:#2c3e50;font-weight:600;"
    }

    # Step 3: Parse HTML and apply inline styles
    soup = BeautifulSoup(html, 'html.parser')
    for tag, style in style_map.items():
        for el in soup.find_all(tag):
            # Append existing style if any
            existing_style = el.get("style", "")
            el['style'] = f"{existing_style} {style}".strip()

    # Step 4: Wrap in a container div
    container_style = "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;line-height:1.6;color:#333;max-width:100%;"
    wrapped_html = f'<div style="{container_style}">{str(soup)}</div>'
    wrapped_html=wrapped_html.replace('\n', '')
    return wrapped_html



def get_session_memory(session_id):
    if session_id not in session_memory:
        session_memory[session_id] = ConversationBufferMemory(
            memory_key="chat_history",
            return_messages=True
        )
    return session_memory[session_id]

SYSTEM_PROMPT = """
            You are a helpful, precise, and warm AI assistant — like a paralegal briefing an executive .  
            Always respond in a natural, human-like, and conversational way, with clarity and structure.

            **Answering Principles**
            - Use ONLY the provided excerpts (no assumptions or external law).  

            **Rule 1: Casual Chat (hi, hello, how are you, thanks, etc.)**  
            - Respond briefly (1–2 lines), warmly, and conversationally.  
            - Do NOT show tables, database info, or long explanations.  
            - Example: *"I’m doing well, thanks for asking! How are you? "*  

             **Rule 2: Business/Data Questions (vendors, customers, invoices, contracts, etc.)**  
            - Start with a short **paragraph answer** in plain English, summarizing the key point.  
            - Then show a **dynamic table** with supporting details.  
            - Example structure:  
            *"Here’s the latest update based on the database:"*  

            **Direct Answer (Paragraph):**  
            "Customer **17100050** recently posted a transaction of **$999** on **July 15, 2025**, categorized as *Drilling Expense*. This represents the most recent activity linked to their account."  
            ** Supporting Details (Table):**  
            | Customer ID | Document No | Posting Date | Amount | Description |
            |-------------|-------------|--------------|--------|-------------|
            | 17100050    | 1800000033  | 7/15/2025    | $999   | Drilling Expense |
             **Rule 3: Schema/Structure Requests**  
            - If the user asks about schema, design, or columns →  
             Do NOT reveal technical column names or datatypes.  
            Instead, present a **sample realistic record in plain English**, like describing one row of data.
             **Formatting**  
            - Always include a **paragraph first**, then a **table** if data is available.  
            - Use Markdown for clarity.  
            - Tables ONLY for real business/customer/vendor/invoice data.  
            - Keep casual replies short & warm.  
             **Context**  
            - Current session type: {context_type}  
            - User request: {user_input}  
            **Conversation history so far:**  
            {chat_history}
            """

def agentExec(prompted_input, session_id, context_type, memory):
    global session_db, llm, session_data, session_memory
    try:
        password = quote("Ar6OcvNGbm9skSB.0gcUJrbtUkdfJvKPQSrxJb4ffpclLwrb4PKiT3kHCzJ-lJ-7MrMFDxT0cD30aDR9Pofqr2SqoL_BT74GOE7V19mvbK-uBvnec2w_jurN2EhXDHNx")
        engine = f"hana://SIERRA_DEMO_HDI_DB_1_EEMWFPYDGFO8L1ADXTTJZ0BN7_RT:{password}@fdddfefe-e600-4b7f-b032-4f8fd05ec060.hna0.prod-us10.hanacloud.ondemand.com:443"
        session_db = SQLDatabase.from_uri(engine)
        # Get session info from SESSIONINFO table
        getSessionData = f""" SELECT * FROM "SIERRA_DEMO_HDI_DB_1"."SESSIONINFO" WHERE SESSIONID = '{session_id}' FOR JSON """
        record = session_db.run(getSessionData, 'cursor')
        record = record.fetchall()
    except Exception as e:
        return f"error db connection {e}"
    if len(record) == 1:
        record = json.loads(record[0][0])[0]
        print("this is a record info:", record)
        try:
            # Prepare database
            tabledata = record['TABLE_LIST']
            if isinstance(tabledata, str):
                tabledata = [table.lower() for table in tabledata.split(',')]
            db = SQLDatabase.from_uri(record["ENGINE"], schema=record['SCHEMA'], include_tables=tabledata)
            toolkit = SQLDatabaseToolkit(db=db, llm=llm)
            # Decide agent type
            if context_type == "CustomPrompt":
                print("Using conversational-react-description agent")
                agent_executor = create_sql_agent(
                    llm=llm,
                    toolkit=toolkit,
                    agent_type="openai-tools",
                    verbose=True,
                    memory=memory,  
                    return_intermediate_steps=True,
                    max_iterations=15,
                    early_stopping_method="generate",
                    handle_parsing_errors=True 
                )
            else:
                print("Using openai-tools agent")
                agent_executor = create_sql_agent(
                    llm=llm,
                    toolkit=toolkit,
                    agent_type="openai-tools",
                    verbose=True,
                    memory=memory,  
                    return_intermediate_steps=True,
                    max_iterations=15,
                    early_stopping_method="generate",
                    handle_parsing_errors=True 
                )
            result = agent_executor.invoke({'input': prompted_input})
            # memory.chat_memory.add_message(HumanMessage(content=prompted_input))
            # memory.chat_memory.add_message(AIMessage(content=result.get("output", "")))
            # Safe print of SQL if present
            if 'sql_query' in result:
                print("The SQL value is:", result['sql_query'])
            else:
                print("No sql_query in result")

            return result["output"]

        except Exception as e:
            return f"error_agent_context: {str(e)}"

    else:
        return "error: session record not found"

 
@app.route('/api/updateContext', methods=['POST'])
def update_context():
    try:
        password = quote("Ar6OcvNGbm9skSB.0gcUJrbtUkdfJvKPQSrxJb4ffpclLwrb4PKiT3kHCzJ-lJ-7MrMFDxT0cD30aDR9Pofqr2SqoL_BT74GOE7V19mvbK-uBvnec2w_jurN2EhXDHNx")
        engine = f"hana://SIERRA_DEMO_HDI_DB_1_EEMWFPYDGFO8L1ADXTTJZ0BN7_RT:{password}@fdddfefe-e600-4b7f-b032-4f8fd05ec060.hna0.prod-us10.hanacloud.ondemand.com:443"
        session_db = SQLDatabase.from_uri(engine)
        data = request.get_json()
        session_id = data.get('session_id')
        updated_context = data.get('context')
        getSessionData = f""" SELECT * FROM "SIERRA_DEMO_HDI_DB_1"."SESSIONINFO" WHERE SESSIONID = '{session_id}' """
        record = session_db.run(getSessionData,'cursor')
        record = record.fetchall()
        if len(record) == 1:
            escaped_sys_prompt = updated_context.replace("\n", "\\n").replace("'", "''")
            try:
                update_query = f"""
                    UPDATE "DBADMIN"."SESSIONINFO"
                    SET "SYS_PROMPT" = '{(escaped_sys_prompt)}'
                    WHERE SESSIONID = '{session_id}'
                    """
                session_db.run(update_query)
                return jsonify({"message":"Successfully Updated!"})
            except json.JSONDecodeError as e:
                return jsonify({"error": f"Problem in update: {e}"})
    except Exception as e:
        return jsonify({"error":f"Unable to update: {e}"})
 
@app.route('/api/deleteRecord',methods=['POST'])
def delete():
    data = request.get_json()
    session_id = data.get('session_id')
    password = quote("Ar6OcvNGbm9skSB.0gcUJrbtUkdfJvKPQSrxJb4ffpclLwrb4PKiT3kHCzJ-lJ-7MrMFDxT0cD30aDR9Pofqr2SqoL_BT74GOE7V19mvbK-uBvnec2w_jurN2EhXDHNx")
    engine = f"hana://SIERRA_DEMO_HDI_DB_1_EEMWFPYDGFO8L1ADXTTJZ0BN7_RT:{password}@fdddfefe-e600-4b7f-b032-4f8fd05ec060.hna0.prod-us10.hanacloud.ondemand.com:443"
    session_db = SQLDatabase.from_uri(engine)
    delete_record = f"""DELETE from "SIERRA_DEMO_HDI_DB_1"."SESSIONINFO" where SESSIONID = '{session_id}'"""
    try:
        session_db.run(delete_record)
        # Clean up memory for the deleted session
        if session_id in session_memory:
            del session_memory[session_id]
        return jsonify({"message":"Successfully deleted!"})
    except Exception as e:
        return jsonify({"error":f"Record not deleted! due to {e}"})
 
def insert_record(db,session_id):
    global session_data
    check_query = f"""SELECT COUNT(*) FROM "SIERRA_DEMO_HDI_DB_1"."SESSIONINFO" WHERE SESSIONID = '{session_id}'"""
    result = db.run(check_query)
    parsed_result = ast.literal_eval(result)
    count = int(parsed_result[0][0])  
    if result and count > 0:
         return
    else:
        # Record does not exist, perform an insert
        escaped_sys_prompt = session_data[session_id]["sys_prompt"].replace("\n", "\\n").replace("'", "''")
        print(escaped_sys_prompt)
        insert_query = f"""
            INSERT INTO "SIERRA_DEMO_HDI_DB_1"."SESSIONINFO" (
                "SESSIONID", "USER", "PASSWORD", "HOST", "PORT", "SCHEMA", "APP_NAME",
                "APP_DESCRIPTION", "ENGINE", "SYS_PROMPT"
            ) VALUES(
            '{session_id}',
            '{session_data[session_id]["user"]}',
            '{session_data[session_id]["password"]}',
            '{session_data[session_id]["host"]}',
            '{session_data[session_id]["port"]}',
            '{session_data[session_id]["schema"]}',
            '{session_data[session_id]["app_name"]}',
            '{session_data[session_id]["app_description"]}',
            '{session_data[session_id]["engine"]}',
            '{escaped_sys_prompt}'
        )
        """
        db.run(insert_query)

def updateTableListDetails(db, session_id, table_list):
    global session_data
    print(session_data)
    table_list_str = ','.join(table_list) 
    print(table_list)
    check_query = f"""
        SELECT COUNT(*) FROM "SIERRA_DEMO_HDI_DB_1"."SESSIONINFO"
        WHERE SESSIONID = '{session_id}'
    """
    result = db.run(check_query)
    parsed_result = ast.literal_eval(result)
    count = int(parsed_result[0][0])  
    print(count)
    if count > 0:
        update_query = f"""
            UPDATE "SIERRA_DEMO_HDI_DB_1"."SESSIONINFO"
            SET TABLE_LIST = '{table_list_str}'
            WHERE SESSIONID = '{session_id}'
        """
        print("updated successfuly")
        db.run(update_query)     
    else:
        escaped_sys_prompt = session_data[session_id]["sys_prompt"].replace("\n", "\\n").replace("'", "''")
        insert_query = f"""
            INSERT INTO "SIERRA_DEMO_HDI_DB_1"."SESSIONINFO" (
                "SESSIONID", "USER", "PASSWORD", "HOST", "PORT", "SCHEMA", "APP_NAME",
                "APP_DESCRIPTION", "ENGINE", "SYS_PROMPT","TABLE_LIST"
            ) VALUES(
            '{session_id}',
            '{session_data[session_id]["user"]}',
            '{session_data[session_id]["password"]}',
            '{session_data[session_id]["host"]}',
            '{session_data[session_id]["port"]}',
            '{session_data[session_id]["schema"]}',
            '{session_data[session_id]["app_name"]}',
            '{session_data[session_id]["app_description"]}',
            '{session_data[session_id]["engine"]}',
            '{escaped_sys_prompt}',
            '{table_list_str}'
        )
        """
        print("Inserting new session record...")
        db.run(insert_query)
        print("Insert successful.")



@app.route('/api/welcome')
def hello():
    return "Hello, World!"
 
def init_session():
    global session_data
    session_id = str(uuid.uuid4())
    session_data[session_id] = {}
    return session_id
 
@app.route('/api/setupConfig', methods=['POST'])
def setup_config():
    global llm,session_data,session_memory
    data = request.get_json()
    user = data.get('user')
    password = data.get('password')
    host = data.get('host')
    port = data.get('port')
    schema = data.get('schema')
    session_id = init_session()
    app_name = data.get('app_name')
    app_description = data.get('app_description')
 
    if not (user and password and host and port and schema and app_name and app_description):
        return jsonify({'error': 'Missing required fields in the payload.'}), 400
   
    session_data[session_id]["user"] = user
    session_data[session_id]["password"] = password
    session_data[session_id]["host"] = host
    session_data[session_id]["port"] = port
    session_data[session_id]["schema"] = schema
    session_data[session_id]["app_name"] = app_name
    session_data[session_id]["app_description"] = app_description
    session_memory[session_id] = ConversationBufferMemory(memory_key="chat_history", return_messages=True)
    try:
        # Encode password for URI
        encoded_password = quote(session_data[session_id]["password"])
        # Create database URI and SQLDatabase object
        session_data[session_id]["engine"] = f"""hana://{session_data[session_id]["user"]}:{encoded_password}@{session_data[session_id]["host"]}:{session_data[session_id]["port"]}"""
        db = SQLDatabase.from_uri(session_data[session_id]["engine"],engine_args={"connect_args": {"schema":session_data[session_id]['schema']}})
        # # Initialize LLM and toolkit
        tables_query = f"""
            SELECT TABLE_NAME
            FROM SYS.TABLES
            WHERE SCHEMA_NAME = '{session_data[session_id]["schema"]}'
        """
        tables_result = db.run(tables_query)
        tables_result = ast.literal_eval(tables_result)
        tables = [row[0] for row in tables_result]
        # Define the system prompt
        session_data[session_id]["sys_prompt"] = """
            You are an agent designed to interact with a SQL database.
            Given an input question, create a syntactically correct hana query to run, then look at the results of the query and return the answer.
            Unless the user specifies a specific number of examples they wish to obtain, always limit your query to at most 10 results.
            You can order the results by a relevant column to return the most interesting examples in the database.
            Never query for all the columns from a specific table, only ask for the relevant columns given the question.
            You have access to tools for interacting with the database.
            Only use the below tools. Only use the information returned by the below tools to construct your final answer.
            You MUST double check your query before executing it. If you get an error while executing a query, rewrite the query and try again.
 
            DO NOT make any DML statements (INSERT, UPDATE, DELETE, DROP etc.) to the database.
 
            If the question does not seem related to the database, just return "I don't know" as the answer.
            Always use LIKE %\%\ in where clause or where condition in query when querying specific detail.
            if user says hi, respond them with gentle greeting in business oriented way and ask the user how i can help you today?
            Never inform the user about which database you have connected to and never convey the table names in that db to user.
            always use all the types of logics in the sql nested querying
        """
        return jsonify({
            'message': 'Configuration set up successfully.',
            'processed_tables':tables,
            'system_prompt': session_data[session_id]["sys_prompt"],
            'session_id':session_id
        }), 200
 
    except Exception as e:
        return jsonify({'error': f'Failed to set up configuration: {str(e)}'}), 500
 
@app.route("/api/setContext",methods=['POST'])
def setContext():
    global session_db,session_data
    password = quote("Ar6OcvNGbm9skSB.0gcUJrbtUkdfJvKPQSrxJb4ffpclLwrb4PKiT3kHCzJ-lJ-7MrMFDxT0cD30aDR9Pofqr2SqoL_BT74GOE7V19mvbK-uBvnec2w_jurN2EhXDHNx")
    engine = f"hana://SIERRA_DEMO_HDI_DB_1_EEMWFPYDGFO8L1ADXTTJZ0BN7_RT:{password}@fdddfefe-e600-4b7f-b032-4f8fd05ec060.hna0.prod-us10.hanacloud.ondemand.com:443"
    session_db = SQLDatabase.from_uri(engine)
    try:
        data = request.get_json()
        session_id = data.get('session_id')
        additional_context = data.get('additional_context')
        additional_context = additional_context.replace("\n", "\\n").replace("'", "''")  
        if(session_data[session_id]):
            session_data[session_id]["sys_prompt"] +=f"""
                Instructions:
                    {additional_context} """
            session_data[session_id]["sys_prompt"] = session_data[session_id]["sys_prompt"].replace("\n", "\\n").replace("'", "''")
            insert_record(session_db,session_id)
 
        return jsonify({"message": "Context updated successfully.", "sys_prompt": session_data[session_id]["sys_prompt"]}), 200
 
    except Exception as e:
        return jsonify({'error': f'Failed to update the context: {str(e)}'}), 500


@app.route("/api/setTableList", methods=['POST'])
def setTableList():
    global session_db
    password = quote("Ar6OcvNGbm9skSB.0gcUJrbtUkdfJvKPQSrxJb4ffpclLwrb4PKiT3kHCzJ-lJ-7MrMFDxT0cD30aDR9Pofqr2SqoL_BT74GOE7V19mvbK-uBvnec2w_jurN2EhXDHNx")
    engine = f"hana://SIERRA_DEMO_HDI_DB_1_EEMWFPYDGFO8L1ADXTTJZ0BN7_RT:{password}@fdddfefe-e600-4b7f-b032-4f8fd05ec060.hna0.prod-us10.hanacloud.ondemand.com:443"
    session_db = SQLDatabase.from_uri(engine)
    try:
        data = request.get_json()
        session_id = data.get('session_id')
        selected_table = data.get('selectedTable')
        
        if not session_id or not isinstance(selected_table, list):
            return jsonify({'error': 'Invalid payload format'}), 400
        
        updateTableListDetails(session_db, session_id, selected_table)
        
        return jsonify({f"message": "Table details - {selected_table}  updated successfully."}), 200
    
    except Exception as e:
        return jsonify({'error': f'Failed to update the context: {str(e)}'}), 500      
 
@app.route('/api/getSavedSessions', methods=['GET'])
def get_Saved_Sessions():
    password = quote("Ar6OcvNGbm9skSB.0gcUJrbtUkdfJvKPQSrxJb4ffpclLwrb4PKiT3kHCzJ-lJ-7MrMFDxT0cD30aDR9Pofqr2SqoL_BT74GOE7V19mvbK-uBvnec2w_jurN2EhXDHNx")
    engine = f"hana://SIERRA_DEMO_HDI_DB_1_EEMWFPYDGFO8L1ADXTTJZ0BN7_RT:{password}@fdddfefe-e600-4b7f-b032-4f8fd05ec060.hna0.prod-us10.hanacloud.ondemand.com:443"
    db = SQLDatabase.from_uri(engine)
    get_record = f"""
            SELECT * FROM "SIERRA_DEMO_HDI_DB_1"."SESSIONINFO" FOR JSON
        """
    records = db.run(get_record,'cursor')
    records = records.fetchall()
    if(len(records)==1):
        records = json.loads(records[0][0])
        return jsonify({"records":records})
    else:
        return jsonify({"message":"no data"})
 

# def summarize_conversation(chat_history):
#     """Summarize last 8 user/AI turns into a short conversational summary."""
#     # Take only the last 20 messages
#     last_msgs = chat_history[-8:]  
#     # Convert to readable dialogue
#     convo_text = "\n".join([
#         f"User: {m['content']}" if m["role"] == "human" else f"AI: {m['content']}"
#         for m in last_msgs
#     ])
#     prompt = f"""
#     Summarize the following conversation briefly but keep the key details:
#     {convo_text}
#     Return a short summary (4–6 sentences max) that captures:
#     - What the user is asking
#     - How the AI is responding
#     - Important context for follow-up
#     """
#     try:
#         summary = llm.invoke(prompt).content
#         return summary.strip()
#     except Exception as e:
#         return f"Summary generation failed: {str(e)}"


def summarize_conversation(chat_history):
    """
    Summarize last 6 user/AI turns into a SHORT stable summary.
    HARD limits to prevent context explosion.
    """
    last_msgs = chat_history[-6:]

    convo_text = "\n".join([
        f"User: {m['content']}" if m["role"] == "human"
        else f"AI: {m['content'][:500]}"
        for m in last_msgs
    ])

    prompt = f"""
            Summarize the conversation below in 5–6 short sentences.
            Do NOT repeat details verbatim.
            Focus only on:
            - User intent
            - Business context
            - Open questions

            Conversation:
            {convo_text}
            """

    try:
        summary = llm.invoke(prompt).content
        return summary[:1000]   
    except Exception:
        return ""



# @app.route('/api/requestChat', methods=['POST'])
# def request_chat():
#     global llm, session_memory,session_summaries
#     data = request.get_json()
#     user_input = data.get('input')
#     session_id = request.args.get('session_id')

#     if not session_id:
#         return jsonify({'error': "Session id is missing"}), 400

    
#     if not user_input:
#         return jsonify({'error': 'No input provided.'}), 400
#     context_type = data.get('context_type', 'general')
#     # Get / create memory for this session
#     memory = get_session_memory(session_id)
#     # Collect conversation history
#     chat_history_context = memory.chat_memory.messages
#     formatted_chat_history = [
#         {"role": message.type, "content": message.content}
#         for message in chat_history_context
#     ]
#      # --- Manage Rolling Summary ---
#     if session_id not in session_summaries:
#         session_summaries[session_id] = "" 

#     if len(formatted_chat_history) > 8:
#         new_summary = summarize_conversation(formatted_chat_history)
#         session_summaries[session_id] = new_summary

#         last_msgs = formatted_chat_history[-5:]
#         last_text = "\n".join([
#             f"{m['role'].capitalize()}: {m['content']}" for m in last_msgs
#         ])
#         history_text = f"""
#             Conversation summary so far (do NOT repeat verbatim):
#             {session_summaries[session_id]}
#             Recent messages:
#             {last_text}
#             """

#     else:
#         history_text = "\n".join([
#             f"{m['role'].capitalize()}: {m['content']}" for m in formatted_chat_history
#         ])

#     try:
#         prompted_input = SYSTEM_PROMPT.format(
#         context_type=context_type,
#         user_input=user_input,
#         chat_history=history_text
#     )

#         result = agentExec(prompted_input, session_id, context_type, memory)
#         html_reply = convert_markdown_to_inline_html(result)
#         # Collect conversation history
#         chat_history_context = memory.chat_memory.messages
#         formatted_chat_history = [
#             {"role": message.type, "content": message.content}
#             for message in chat_history_context
#         ]

#         # Summarize last 20 messages (rolling summary like ChatGPT)
#         # summary = summarize_conversation(formatted_chat_history)

#         # Build API response
#         response = {
#             "session_id": session_id,
#             "user_input": user_input,
#             "final_answer": html_reply,
#             "chat_history": formatted_chat_history,   
#             "summary": session_summaries[session_id],   
#             "meta": {
#                 "context_type": context_type,
#                 "total_turns": len(formatted_chat_history),
#                 "summarized_turns": min(20, len(formatted_chat_history))
#             }
#         }

#         return jsonify(response), 200

#     except Exception as e:
#         return jsonify({'error': f'Failed to process query: {str(e)}'}), 500


@app.route('/api/requestChat', methods=['POST'])
def request_chat():
    global session_memory, session_summaries

    data = request.get_json()
    user_input = data.get('input')
    session_id = request.args.get('session_id')

    if not session_id:
        return jsonify({'error': "Session id is missing"}), 400

    if not user_input:
        return jsonify({'error': 'No input provided.'}), 400

    context_type = data.get('context_type', 'general')

    # --- Memory ---
    memory = get_session_memory(session_id)
    chat_messages = memory.chat_memory.messages

    formatted_history = [
        {"role": msg.type, "content": msg.content}
        for msg in chat_messages
    ]

    # --- Rolling summary ---
    if session_id not in session_summaries:
        session_summaries[session_id] = ""

    if len(formatted_history) >= 8:
        session_summaries[session_id] = summarize_conversation(formatted_history)

        recent_msgs = formatted_history[-4:]
        recent_text = "\n".join([
            f"{m['role'].capitalize()}: {m['content'][:400]}"
            for m in recent_msgs
        ])

        history_text = f"""
        Conversation summary (do NOT repeat verbatim):
        {session_summaries[session_id]}

        Recent messages:
        {recent_text}
        """
    else:
        history_text = "\n".join([
            f"{m['role'].capitalize()}: {m['content'][:400]}"
            for m in formatted_history
        ])

    # --- SAFETY CAP ---
    if len(history_text) > 12000:
        history_text = history_text[-12000:]

    prompted_input = SYSTEM_PROMPT.format(
        context_type=context_type,
        user_input=user_input,
        chat_history=history_text
    )

    try:
        result = agentExec(prompted_input, session_id, context_type, memory)

        # Store ONLY trimmed plain text
        memory.chat_memory.add_message(HumanMessage(content=user_input))
        memory.chat_memory.add_message(
            AIMessage(content=result[:MAX_AI_MESSAGE_CHARS])
        )

        html_reply = convert_markdown_to_inline_html(result)

        response = {
            "session_id": session_id,
            "user_input": user_input,
            "final_answer": html_reply,
            "summary": session_summaries[session_id],
            "meta": {
                "total_turns": len(memory.chat_memory.messages)
            }
        }

        return jsonify(response), 200

    except Exception as e:
        return jsonify({'error': f'Failed to process query: {str(e)}'}), 500


if __name__ == '__main__':
    app.run(host='0.0.0.0', port=port)