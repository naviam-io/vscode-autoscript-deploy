import { applyValues, currentUserInfo, hasAttribute, newStringSet, setValue, withMboSet } from '../core/util';
import { HttpRequest, isCreateOnly, parseJsonBody, Route, ScriptError } from '../http/router';

export interface FormSummary {
    label: string;
    description: string;
    inspformnum: string;
    name: string;
    status: string;
    id: number;
}

export interface DeployFormOptions {
    createOnly?: boolean;
}

function formStatuses(internalValues: string[]): string {
    const MXServer = Java.type('psdi.server.MXServer');
    const translator = MXServer.getMXServer().getMaximoDD().getTranslator();
    return internalValues
        .map(function (value: string): string {
            return String(translator.toExternalList('INSPECTFORMSTATUS', value));
        })
        .join(', ');
}

export function formExists(name: string): boolean {
    const SqlFormat = Java.type('psdi.mbo.SqlFormat');
    return withMboSet('INSPECTIONFORM', function (inspectionFormSet: any): boolean {
        const sqlf = new SqlFormat('name = :1 and hasrevision = :no');
        sqlf.setObject(1, 'INSPECTIONFORM', 'NAME', name);
        inspectionFormSet.setWhere(sqlf.format());
        return !inspectionFormSet.isEmpty();
    });
}

export function listForms(): FormSummary[] {
    const SqlFormat = Java.type('psdi.mbo.SqlFormat');
    return withMboSet('INSPECTIONFORM', function (inspectionFormSet: any): FormSummary[] {
        inspectionFormSet.setOrderBy('inspformnum, revision desc');
        const sqlf = new SqlFormat('status != :1');
        sqlf.setObject(1, 'INSPECTIONFORM', 'STATUS', 'REVISED');
        inspectionFormSet.setWhere(sqlf.format());

        const seen = newStringSet();
        const inspectionForms: FormSummary[] = [];
        let inspectionForm = inspectionFormSet.moveFirst();
        while (inspectionForm) {
            const formNum = String(inspectionForm.getString('INSPFORMNUM'));
            if (seen.add(formNum)) {
                inspectionForms.push({
                    label: String(inspectionForm.getString('NAME')),
                    description: formNum,
                    inspformnum: formNum,
                    name: String(inspectionForm.getString('NAME')),
                    status: String(inspectionForm.getString('STATUS')),
                    id: Number(inspectionForm.getUniqueIDValue())
                });
            }
            inspectionForm = inspectionFormSet.moveNext();
        }
        return inspectionForms;
    });
}

function fixInspectionAppDocTypes(): void {
    const SqlFormat = Java.type('psdi.mbo.SqlFormat');
    const allApplications = ['INSPECTOR', 'INSPECTORSUP', 'INSPECTION'];

    const applications = withMboSet('MAXAPPS', function (appsSet: any): string[] {
        const found: string[] = [];
        for (let i = 0; i < allApplications.length; i++) {
            const application = allApplications[i];
            const sqlfCheck = new SqlFormat('app = :1');
            sqlfCheck.setObject(1, 'MAXAPPS', 'APP', application);
            appsSet.setWhere(sqlfCheck.format());
            appsSet.reset();
            if (!appsSet.isEmpty()) {
                found.push(application);
            }
        }
        return found;
    });

    if (applications.length === 0) {
        return;
    }

    withMboSet('DOCTYPES', function (docTypesSet: any): void {
        for (let i = 0; i < applications.length; i++) {
            const application = applications[i];
            const sqlf = new SqlFormat('doctype not in (select doctype from appdoctype where app = :1)');
            sqlf.setObject(1, 'APPDOCTYPE', 'APP', application);
            docTypesSet.setWhere(sqlf.format());
            docTypesSet.reset();

            let docTypes = docTypesSet.moveFirst();
            while (docTypes) {
                const appDocType = docTypes.getMboSet('APPDOCTYPE').add();
                appDocType.setValue('APP', application);
                appDocType.setValue('DOCTYPE', docTypes.getString('DOCTYPE'));
                docTypes = docTypesSet.moveNext();
            }
            docTypesSet.save();
        }
    });
}

function encodeAudioIfPresent(mbo: any, attr: string): string | undefined {
    try {
        if (hasAttribute(mbo, attr) && !mbo.isNull(attr)) {
            const Base64 = Java.type('java.util.Base64');
            return String(Base64.getEncoder().encodeToString(mbo.getBytes(attr)));
        }
    } catch (ignored) {}
    return undefined;
}

function decodeAudioIfPresent(mbo: any, attr: string, base64Value: any): void {
    if (typeof base64Value === 'undefined' || base64Value === null) {
        return;
    }
    try {
        if (hasAttribute(mbo, attr)) {
            const Base64 = Java.type('java.util.Base64');
            mbo.setValue(attr, Base64.getDecoder().decode(String(base64Value)));
        }
    } catch (ignored) {}
}

export function extractForm(formId: string | number): any {
    const Version = Java.type('psdi.util.Version');
    return withMboSet('INSPECTIONFORM', function (inspectionFormSet: any): any {
        const inspectionForm = inspectionFormSet.getMboForUniqueId(Number(formId));
        if (!inspectionForm) {
            throw new ScriptError('form_not_found', 'Inspection form ' + formId + ' was not found.');
        }

        const result: Record<string, any> = {
            sourceVersion: String(Version.getProductVersion()),
            activateOnDeploy: false,
            inspformnum: String(inspectionForm.getString('INSPFORMNUM')),
            revision: Number(inspectionForm.getInt('REVISION')),
            name: String(inspectionForm.getString('NAME')),
            instructions: String(inspectionForm.getString('DESCRIPTION_LONGDESCRIPTION')),
            reason: String(inspectionForm.getString('REASON')),
            type: String(inspectionForm.getString('TYPE')),
            readconfirmation: Boolean(inspectionForm.getBoolean('READCONFIRMATION')),
            audioguided: Boolean(inspectionForm.getBoolean('AUDIOGUIDED'))
        };

        const audioForm = encodeAudioIfPresent(inspectionForm, 'AUDIOCACHEFORM');
        if (typeof audioForm !== 'undefined') {
            result.audiocacheform = audioForm;
        }

        const inspQuestionSet = inspectionForm.getMboSet('INSPQUESTION');
        let inspQuestion = inspQuestionSet.moveFirst();
        const questions: any[] = [];
        const cascadeoptions: any[] = [];

        while (inspQuestion) {
            const question: Record<string, any> = {
                inspquestionnum: String(inspQuestion.getString('INSPQUESTIONNUM')),
                inspformnum: String(inspQuestion.getString('INSPFORMNUM')),
                description: String(inspQuestion.getString('DESCRIPTION')),
                information: String(inspQuestion.getString('DESCRIPTION_LONGDESCRIPTION'))
            };
            if (!inspQuestion.isNull('GROUPID')) {
                question.groupid = Number(inspQuestion.getInt('GROUPID'));
            }
            question.sequence = Number(inspQuestion.getInt('SEQUENCE'));
            question.groupseq = Number(inspQuestion.getDouble('GROUPSEQ'));
            question.required = Boolean(inspQuestion.getBoolean('REQUIRED'));

            const audioQuestion = encodeAudioIfPresent(inspQuestion, 'AUDIOCACHEQUESTION');
            if (typeof audioQuestion !== 'undefined') {
                question.audiocachequestion = audioQuestion;
            }

            const inspFieldSet = inspQuestion.getMboSet('INSPFIELD');
            let inspField = inspFieldSet.moveFirst();
            const fields: any[] = [];

            while (inspField) {
                const field: Record<string, any> = {
                    inspfieldnum: String(inspField.getString('INSPFIELDNUM')),
                    inspquestionnum: String(inspField.getString('INSPQUESTIONNUM')),
                    inspformnum: String(inspField.getString('INSPFORMNUM')),
                    fieldtype: String(inspField.getString('FIELDTYPE')),
                    description: String(inspField.getString('DESCRIPTION')),
                    sequence: Number(inspField.getInt('SEQUENCE')),
                    required: Boolean(inspField.getBoolean('REQUIRED')),
                    initiallabel: String(inspField.getString('INITIALLABEL')),
                    endlabel: String(inspField.getString('ENDLABEL'))
                };
                if (!inspField.isNull('STEPS')) {
                    field.steps = Number(inspField.getInt('STEPS'));
                }
                if (!inspField.isNull('INITIALVALUE')) {
                    field.initialvalue = Number(inspField.getInt('INITIALVALUE'));
                }
                if (!inspField.isNull('ENDVALUE')) {
                    field.endvalue = Number(inspField.getInt('ENDVALUE'));
                }

                field.metername = String(inspField.getString('METERNAME'));
                field.metertype = String(inspField.getString('METERTYPE'));
                field.showdate = Boolean(inspField.getBoolean('SHOWDATE'));
                field.showtime = Boolean(inspField.getBoolean('SHOWTIME'));
                field.doctype = String(inspField.getString('DOCTYPE'));
                field.visible = Boolean(inspField.getBoolean('VISIBLE'));

                if (hasAttribute(inspField, 'DOMAINID')) {
                    field.domainid = String(inspField.getString('DOMAINID'));
                }
                if (hasAttribute(inspField, 'DOMAINTYPE')) {
                    field.domaintype = String(inspField.getString('DOMAINTYPE'));
                }
                if (!inspField.isNull('DESCRIPTION_LONGDESCRIPTION')) {
                    field.information = String(inspField.getString('DESCRIPTION_LONGDESCRIPTION'));
                }

                const audioField = encodeAudioIfPresent(inspField, 'AUDIOCACHEFIELD');
                if (typeof audioField !== 'undefined') {
                    field.audiocachefield = audioField;
                }
                const audioOption = encodeAudioIfPresent(inspField, 'AUDIOCACHEOPTION');
                if (typeof audioOption !== 'undefined') {
                    field.audiocacheoption = audioOption;
                }

                const inspFieldOptionSet = inspField.getMboSet('INSPFIELDOPTION');
                let inspFieldOption = inspFieldOptionSet.moveFirst();
                const fieldOptions: any[] = [];
                while (inspFieldOption) {
                    const option: Record<string, any> = {
                        inspfieldnum: String(inspFieldOption.getString('INSPFIELDNUM')),
                        inspquestionnum: String(inspFieldOption.getString('INSPQUESTIONNUM')),
                        inspformnum: String(inspFieldOption.getString('INSPFORMNUM')),
                        description: String(inspFieldOption.getString('DESCRIPTION')),
                        sequence: Number(inspFieldOption.getInt('SEQUENCE')),
                        inspectorfeedback: String(inspFieldOption.getString('INSPECTORFEEDBACK')),
                        requireaction: Boolean(inspFieldOption.getBoolean('REQUIREACTION')),
                        color: String(inspFieldOption.getString('COLOR')),
                        icon: String(inspFieldOption.getString('ICON'))
                    };
                    const audioFeedback = encodeAudioIfPresent(inspFieldOption, 'AUDIOCACHEFBACK');
                    if (typeof audioFeedback !== 'undefined') {
                        option.audiocachefback = audioFeedback;
                    }
                    fieldOptions.push(option);
                    inspFieldOption = inspFieldOptionSet.moveNext();
                }
                field.options = fieldOptions;

                const inspCascadeOptionSet = inspField.getMboSet('INSPCASCADEOPTIONSRC');
                let inspCascadeOption = inspCascadeOptionSet.moveFirst();
                while (inspCascadeOption) {
                    cascadeoptions.push({
                        inspcascadeoptionnum: String(inspCascadeOption.getString('INSPCASCADEOPTIONNUM')),
                        inspformnum: String(inspCascadeOption.getString('INSPFORMNUM')),
                        srcquestion: String(inspCascadeOption.getString('SRCQUESTION')),
                        srcfield: String(inspCascadeOption.getString('SRCFIELD')),
                        srctxtresponse: String(inspCascadeOption.getString('SRCTXTRESPONSE')),
                        tgtquestion: String(inspCascadeOption.getString('TGTQUESTION')),
                        tgtfield: String(inspCascadeOption.getString('TGTFIELD')),
                        visible: Boolean(inspCascadeOption.getBoolean('VISIBLE')),
                        required: Boolean(inspCascadeOption.getBoolean('REQUIRED')),
                        inspectorfeedback: String(inspCascadeOption.getString('INSPECTORFEEDBACK')),
                        showmessage: Boolean(inspCascadeOption.getBoolean('SHOWMESSAGE')),
                        operator1: String(inspCascadeOption.getString('OPERATOR1')),
                        operator2: String(inspCascadeOption.getString('OPERATOR2')),
                        number1: inspCascadeOption.isNull('NUMBER1') ? null : Number(inspCascadeOption.getDouble('NUMBER1')),
                        number2: inspCascadeOption.isNull('NUMBER2') ? null : Number(inspCascadeOption.getDouble('NUMBER2')),
                        requireaction: Boolean(inspCascadeOption.getBoolean('REQUIREACTION'))
                    });
                    inspCascadeOption = inspCascadeOptionSet.moveNext();
                }

                fields.push(field);
                inspField = inspFieldSet.moveNext();
            }

            question.fields = fields;
            questions.push(question);
            inspQuestion = inspQuestionSet.moveNext();
        }

        result.questions = questions;
        result.cascadeoptions = cascadeoptions;

        const inspFormScriptSet = inspectionForm.getMboSet('INSPFORMSCRIPT');
        let inspFormScript = inspFormScriptSet.moveFirst();
        const scripts: any[] = [];
        while (inspFormScript) {
            scripts.push({
                inspformnum: String(inspFormScript.getString('INSPFORMNUM')),
                autoscript: String(inspFormScript.getString('AUTOSCRIPT')),
                sequence: Number(inspFormScript.getInt('SEQUENCE'))
            });
            inspFormScript = inspFormScriptSet.moveNext();
        }
        result.scripts = scripts;

        return result;
    });
}

function importForm(form: any): void {
    const SqlFormat = Java.type('psdi.mbo.SqlFormat');

    fixInspectionAppDocTypes();

    const idToActivate = withMboSet('INSPECTIONFORM', function (inspectionFormSet: any): any {
        let sqlf = new SqlFormat('name = :1 and hasrevision = :no and status in (' + formStatuses(['ACTIVE', 'INACTIVE']) + ')');
        sqlf.setObject(1, 'INSPECTIONFORM', 'NAME', form.name);
        inspectionFormSet.setWhere(sqlf.format());

        let inspectionForm: any;
        if (inspectionFormSet.isEmpty()) {
            sqlf = new SqlFormat('name = :1 and hasrevision = :no and status in (' + formStatuses(['PNDREV', 'DRAFT']) + ')');
            sqlf.setObject(1, 'INSPECTIONFORM', 'NAME', form.name);
            inspectionFormSet.setWhere(sqlf.format());
            inspectionFormSet.reset();
            if (inspectionFormSet.isEmpty()) {
                inspectionForm = inspectionFormSet.add();
                inspectionForm.setValue('NAME', form.name);
            } else {
                inspectionForm = inspectionFormSet.moveFirst();
                setValue(inspectionForm, 'REASON', form.reason);
            }
        } else {
            const sourceInspectionForm = inspectionFormSet.moveFirst();
            sourceInspectionForm.setValue('HASREVISION', true);
            inspectionForm = sourceInspectionForm.initRevision();
            setValue(inspectionForm, 'REASON', form.reason);
        }

        applyValues(inspectionForm, [
            ['TYPE', form.type],
            ['DESCRIPTION_LONGDESCRIPTION', form.instructions],
            ['AUDIOGUIDED', form.audioguided],
            ['READCONFIRMATION', form.readconfirmation]
        ]);
        decodeAudioIfPresent(inspectionForm, 'AUDIOCACHEFORM', form.audiocacheform);

        const formNum = inspectionForm.getString('INSPFORMNUM');
        const revision = inspectionForm.getInt('REVISION');
        const inspQuestionSet = inspectionForm.getMboSet('INSPQUESTION');
        inspQuestionSet.deleteAll();

        const questionNumMap: Record<string, string> = {};
        const fieldNumMap: Record<string, string> = {};

        if (Array.isArray(form.questions)) {
            form.questions.forEach(function (question: any): void {
                const inspQuestion = inspQuestionSet.add();
                const newQuestionNum = String(inspQuestion.getString('INSPQUESTIONNUM'));
                if (typeof question.inspquestionnum !== 'undefined' && question.inspquestionnum !== null) {
                    questionNumMap[String(question.inspquestionnum)] = newQuestionNum;
                }

                inspQuestion.setValue('INSPFORMNUM', formNum);
                inspQuestion.setValue('REVISION', revision);
                applyValues(inspQuestion, [
                    ['DESCRIPTION', question.description],
                    ['DESCRIPTION_LONGDESCRIPTION', question.information],
                    ['GROUPID', question.groupid],
                    ['SEQUENCE', question.sequence],
                    ['GROUPSEQ', question.groupseq]
                ]);
                inspQuestion.setValue('REQUIRED', typeof question.required !== 'undefined' ? question.required : false);
                decodeAudioIfPresent(inspQuestion, 'AUDIOCACHEQUESTION', question.audiocachequestion);

                if (Array.isArray(question.fields)) {
                    const inspFieldSet = inspQuestion.getMboSet('INSPFIELD');
                    question.fields.forEach(function (field: any): void {
                        const inspField = inspFieldSet.add();
                        const newFieldNum = String(inspField.getString('INSPFIELDNUM'));
                        if (typeof field.inspfieldnum !== 'undefined' && field.inspfieldnum !== null) {
                            fieldNumMap[String(field.inspfieldnum)] = newFieldNum;
                        }

                        inspField.setValue('INSPFORMNUM', formNum);
                        inspField.setValue('REVISION', revision);
                        inspField.setValue('INSPQUESTIONNUM', newQuestionNum);
                        applyValues(inspField, [
                            ['SEQUENCE', field.sequence],
                            ['FIELDTYPE', field.fieldtype],
                            ['DESCRIPTION', field.description],
                            ['REQUIRED', field.required],
                            ['INITIALLABEL', field.initiallabel],
                            ['ENDLABEL', field.endlabel],
                            ['STEPS', field.steps],
                            ['INITIALVALUE', field.initialvalue],
                            ['ENDVALUE', field.endvalue],
                            ['METERNAME', field.metername],
                            ['METERTYPE', field.metertype],
                            ['SHOWDATE', field.showdate],
                            ['SHOWTIME', field.showtime],
                            ['DOCTYPE', field.doctype],
                            ['VISIBLE', field.visible],
                            ['DESCRIPTION_LONGDESCRIPTION', field.information],
                            ['DOMAINID', field.domainid],
                            ['DOMAINTYPE', field.domaintype]
                        ]);
                        decodeAudioIfPresent(inspField, 'AUDIOCACHEFIELD', field.audiocachefield);
                        decodeAudioIfPresent(inspField, 'AUDIOCACHEOPTION', field.audiocacheoption);

                        if (Array.isArray(field.options)) {
                            const inspFieldOptionSet = inspField.getMboSet('INSPFIELDOPTION');
                            field.options.forEach(function (option: any): void {
                                const inspFieldOption = inspFieldOptionSet.add();
                                inspFieldOption.setValue('INSPFIELDNUM', newFieldNum);
                                inspFieldOption.setValue('INSPQUESTIONNUM', newQuestionNum);
                                inspFieldOption.setValue('INSPFORMNUM', formNum);
                                inspFieldOption.setValue('REVISION', revision);
                                applyValues(inspFieldOption, [
                                    ['DESCRIPTION', option.description],
                                    ['SEQUENCE', option.sequence],
                                    ['INSPECTORFEEDBACK', option.inspectorfeedback],
                                    ['REQUIREACTION', option.requireaction],
                                    ['COLOR', option.color],
                                    ['ICON', option.icon]
                                ]);
                                decodeAudioIfPresent(inspFieldOption, 'AUDIOCACHEFBACK', option.audiocachefback);
                            });
                        }
                    });
                }
            });

            if (Array.isArray(form.cascadeoptions)) {
                const inspCascadeOptionSet = inspectionForm.getMboSet('$inspcascadeoption', 'INSPCASCADEOPTION', '1!=1');
                form.cascadeoptions.forEach(function (option: any): void {
                    const srcquestion = option.srcquestion != null ? questionNumMap[String(option.srcquestion)] : null;
                    const tgtquestion = option.tgtquestion != null ? questionNumMap[String(option.tgtquestion)] : null;
                    const srcfield = option.srcfield != null ? fieldNumMap[String(option.srcfield)] : null;
                    const tgtfield = option.tgtfield != null ? fieldNumMap[String(option.tgtfield)] : null;

                    if (srcquestion && tgtquestion && srcfield && tgtfield) {
                        const inspCascadeOption = inspCascadeOptionSet.add();
                        inspCascadeOption.setValue('INSPFORMNUM', formNum);
                        inspCascadeOption.setValue('REVISION', revision);
                        inspCascadeOption.setValue('SRCQUESTION', srcquestion);
                        inspCascadeOption.setValue('SRCFIELD', srcfield);
                        inspCascadeOption.setValue('TGTQUESTION', tgtquestion);
                        inspCascadeOption.setValue('TGTFIELD', tgtfield);
                        applyValues(inspCascadeOption, [
                            ['SRCTXTRESPONSE', option.srctxtresponse],
                            ['VISIBLE', option.visible],
                            ['REQUIRED', option.required],
                            ['INSPECTORFEEDBACK', option.inspectorfeedback],
                            ['SHOWMESSAGE', option.showmessage],
                            ['OPERATOR1', option.operator1],
                            ['OPERATOR2', option.operator2],
                            ['NUMBER1', option.number1],
                            ['NUMBER2', option.number2],
                            ['REQUIREACTION', option.requireaction]
                        ]);
                    }
                });
            }

            const inspFormScriptSet = inspectionForm.getMboSet('INSPFORMSCRIPT');
            inspFormScriptSet.deleteAll();

            if (Array.isArray(form.scripts)) {
                form.scripts.forEach(function (script: any): void {
                    const inspFormScript = inspFormScriptSet.add();
                    inspFormScript.setValue('INSPFORMNUM', formNum);
                    inspFormScript.setValue('REVISION', revision);
                    inspFormScript.setValue('AUTOSCRIPT', script.autoscript);
                    inspFormScript.setValue('SEQUENCE', String(script.sequence));
                    inspFormScript.setValue('SITEID', currentUserInfo().getInsertSite());
                });
            }
        }

        inspectionFormSet.save();
        return form.activateOnDeploy ? inspectionForm.getUniqueIDValue() : null;
    });

    if (idToActivate !== null) {
        withMboSet('INSPECTIONFORM', function (activateSet: any): void {
            const activeForm = activateSet.getMboForUniqueId(idToActivate);
            if (activeForm) {
                activeForm.changeFormStatus('ACTIVE');
                activateSet.save();
            }
        });
    }
}

export function deployForm(form: any, opts?: DeployFormOptions): 'created' | 'updated' | 'skipped' {
    if (!form || typeof form !== 'object' || !form.name) {
        throw new ScriptError('missing_form_name', 'An inspection form payload requires a name.');
    }
    const existed = formExists(String(form.name));
    if (opts && opts.createOnly && existed) {
        return 'skipped';
    }
    importForm(form);
    return existed ? 'updated' : 'created';
}

export const formRoutes: Route[] = [
    {
        method: 'GET',
        path: '/forms',
        handle: function () {
            return { inspectionForms: listForms() };
        }
    },
    {
        method: 'GET',
        path: '/forms/:id',
        handle: function (_req: HttpRequest, params: Record<string, string>) {
            return { form: extractForm(params.id) };
        }
    },
    {
        method: 'POST',
        path: '/forms',
        handle: function (req: HttpRequest) {
            const parsed = parseJsonBody(req, 'Deploying an inspection form requires a JSON request body.');
            return { outcome: deployForm(parsed, { createOnly: isCreateOnly(req) }) };
        }
    }
];
